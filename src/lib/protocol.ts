import { record } from './schema.mjs'
import type { History, Id, Metrics, Node, Ping } from './types'

export const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
export const validPort = (value: unknown): value is number =>
  finite(value) && Number.isInteger(value) && value >= 1 && value <= 65535
export const amount = (value: unknown) => (finite(value) && value >= 0 ? value : 0)
export const str = (value: unknown) => (typeof value === 'string' ? value : '')
export const isId = (value: unknown): value is Id =>
  finite(value) || (typeof value === 'string' && value.length > 0)
export const DAY = 86_400_000

export function dateDay(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) return null
  const day = value.slice(0, 10)
  const time = Date.parse(day + 'T00:00:00Z')
  return finite(time) && new Date(time).toISOString().slice(0, 10) === day ? time : null
}

export function daysUntil(value: unknown, now = new Date()) {
  const end = dateDay(value)
  if (end === null) return null
  const start = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return (end - start) / DAY
}

export function expiresIn(node: Pick<Node, 'expires_in' | 'expires_at'>, now?: Date) {
  if (node.expires_in === undefined) return daysUntil(node.expires_at, now)
  return finite(node.expires_in) ? node.expires_in : null
}

export function lastSeenAgo(node: Pick<Node, 'online' | 'last_seen' | 'last_seen_ago'>, now = Date.now()) {
  if (node.online !== false) return null
  if (node.last_seen_ago !== undefined) return finite(node.last_seen_ago) ? Math.max(0, node.last_seen_ago) : null
  return finite(node.last_seen) && node.last_seen > 0 ? Math.max(0, Math.floor(now / 1000 - node.last_seen)) : null
}

const namedCycles = new Map([
  ['monthly', 1],
  ['quarterly', 3],
  ['semiannual', 6],
  ['yearly', 12],
  ['biennial', 24],
  ['triennial', 36],
  ['once', 0],
])
export function billingMonths(cycle: unknown) {
  if (typeof cycle !== 'string') return NaN
  const named = namedCycles.get(cycle)
  if (named !== undefined) return named
  const months = Number(/^(\d+)m$/.exec(cycle)?.[1])
  return months >= 1 && months <= 1200 ? months : NaN
}
export function canonicalCycle(value: string) {
  const months = billingMonths(value)
  return (
    [...namedCycles.entries()].find(([, count]) => count === months)?.[0] ?? (finite(months) ? `${months}m` : '')
  )
}

export const UNGROUPED = Symbol('ungrouped')
export type Group = string | typeof UNGROUPED | null

export function groups(nodes: Pick<Node, 'group'>[]): Group[] {
  const order = new Set<string | typeof UNGROUPED>(nodes.map((node) => str(node.group) || UNGROUPED))
  if (![...order].some((group) => typeof group === 'string')) return []
  return [null, ...order]
}
export function byGroup(nodes: Node[], group: Group) {
  if (group === null) return nodes
  return nodes.filter((node) => group === (str(node.group) || UNGROUPED))
}

export function historyWindows(days: unknown) {
  const whole = (finite(days) && days >= 1 ? Math.min(365, Math.floor(days)) : 7) * 24
  return [...[1, 6, 24, 168, 720, 2160].filter((hours) => hours * 1.25 <= whole), whole]
}
export const historyLabel = (hours: number) => (hours < 24 ? `${hours} 小时` : `${hours / 24} 天`)

function numericMetrics(value: unknown): Metrics | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  return Object.fromEntries(Object.entries(record(value)).filter(([, item]) => finite(item)))
}

export function parseNodes(input: unknown): Node[] {
  const rows = record(input).nodes
  if (!Array.isArray(rows)) throw new Error('节点数据格式无效')
  const seen = new Set<string>()
  const nodes: Node[] = []
  for (const raw of rows) {
    const item = record(raw)
    if (!isId(item.id) || seen.has(String(item.id))) continue
    seen.add(String(item.id))
    nodes.push({
      ...item,
      id: item.id,
      name: str(item.name) || `节点 ${item.id}`,
      online: item.online === true,
      metrics: item.online === true ? numericMetrics(item.metrics) : null,
    })
  }
  return nodes
}

export function parseHistory(input: unknown): History {
  const data = record(input)
  const ping: Ping[] = []
  for (const value of Array.isArray(data.ping) ? data.ping : []) {
    const row = record(value)
    if (!isId(row.task_id) || !finite(row.ts)) continue
    const rawLatency = row.latency === undefined ? row.latency_ms : row.latency
    if (rawLatency !== null && !finite(rawLatency)) continue
    const latency = finite(rawLatency) && rawLatency >= 0 ? rawLatency : null
    const band = row.band
    ping.push({
      task_id: row.task_id,
      ts: row.ts,
      latency,
      loss: finite(row.loss) ? Math.max(0, Math.min(100, row.loss)) : latency === null ? 100 : 0,
      band:
        Array.isArray(band) && finite(band[0]) && finite(band[1]) && band[0] >= 0 && band[1] >= band[0]
          ? [band[0], band[1]]
          : undefined,
    })
  }
  return {
    step: finite(data.step) ? data.step : undefined,
    metrics: (Array.isArray(data.metrics) ? data.metrics : [])
      .map(numericMetrics)
      .filter((row): row is Metrics => row !== null && finite(row.ts)),
    ping,
    probes: Object.fromEntries(Object.entries(record(data.probes)).map(([key, value]) => [key, str(value)])),
    loss: Object.fromEntries(
      Object.entries(record(data.loss)).filter((entry): entry is [string, number] => finite(entry[1])),
    ),
  }
}
export function pingSeries(ping: Ping[], probes: Record<string, string>) {
  const series = new Map<string, { id: string; name: string; points: Ping[] }>()
  for (const point of ping) {
    const id = String(point.task_id)
    if (!series.has(id)) series.set(id, { id, name: str(probes[id]) || `探针 ${id}`, points: [] })
    series.get(id)!.points.push(point)
  }
  return [...series.values()]
}

export function bytes(value: unknown, speed = false) {
  if (!finite(value) || value < 0) return '—'
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']
  const index = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(Math.max(1, value)) / Math.log(1024))))
  const reduced = value / 1024 ** index
  return `${reduced.toFixed(index === 0 ? 0 : reduced < 10 ? 2 : 1)} ${units[index]}${speed ? '/s' : ''}`
}
export function duration(seconds: unknown) {
  if (!finite(seconds) || seconds < 0) return '—'
  if (seconds < 60) return `${Math.floor(seconds)} 秒`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时`
  return `${Math.floor(seconds / 86400)} 天`
}
export function flag(country?: string) {
  const iso = str(country).toUpperCase()
  return /^[A-Z]{2}$/.test(iso)
    ? String.fromCodePoint(...[...iso].map((letter) => 127397 + letter.charCodeAt(0)))
    : '🌐'
}
export function percentage(used: unknown, total: unknown) {
  return finite(used) && finite(total) && total > 0 ? Math.max(0, Math.min(100, (used / total) * 100)) : null
}
