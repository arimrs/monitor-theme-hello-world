import { amount, DAY } from './protocol'
import type { Node } from './types'

export const counterKeys = ['month_rx', 'month_tx', 'total_rx', 'total_tx'] as const
export type TrafficPatch = Partial<Record<(typeof counterKeys)[number], number>>
export const trafficModes = { sum: '双向', max: '取大', tx: '仅出站', rx: '仅入站' }
export type TrafficMode = keyof typeof trafficModes
export type QuotaPatch = Partial<{ traffic_mode: TrafficMode; traffic_reset_day: number; traffic_limit: number }>
export type Calibration = TrafficPatch & QuotaPatch
export type Unit = 'GiB' | 'TiB'
export function toBytes(text: string, unit: Unit) {
  const parts = /^(\d+)(?:\.(\d+))?$/.exec(text.trim())
  if (!parts || text.length > 80) throw new Error('请输入非负十进制数值')
  const decimals = parts[2] ?? ''
  const scale = 10n ** BigInt(decimals.length)
  const numerator = BigInt(parts[1] + decimals) * (unit === 'TiB' ? 2n ** 40n : 2n ** 30n)
  const bytes = Number((numerator + scale / 2n) / scale)
  if (!Number.isSafeInteger(bytes)) throw new Error('字节数超出精确整数范围')
  return bytes
}
export const validBytes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
export function trafficMode(raw?: string): TrafficMode {
  return raw === 'up'
    ? 'tx'
    : raw === 'down'
      ? 'rx'
      : raw && Object.hasOwn(trafficModes, raw)
        ? (raw as TrafficMode)
        : 'sum'
}

export function trafficForecast(node: Node, now = new Date()) {
  const mode = trafficMode(node.traffic_mode)
  const rx = amount(node.month_rx ?? node.metrics?.month_rx),
    tx = amount(node.month_tx ?? node.metrics?.month_tx)
  const used =
    node.month_rx == null &&
    node.month_tx == null &&
    node.metrics?.month_rx == null &&
    node.metrics?.month_tx == null
      ? amount(node.month_used)
      : mode === 'rx'
        ? rx
        : mode === 'tx'
          ? tx
          : mode === 'max'
            ? Math.max(rx, tx)
            : rx + tx
  const limit = amount(node.traffic_limit),
    day = Math.max(1, Math.min(31, node.traffic_reset_day || 1))
  const year = now.getFullYear(),
    month = now.getMonth()
  const boundary = (offset: number) =>
    new Date(year, month + offset, Math.min(day, new Date(year, month + offset + 1, 0).getDate())).getTime()
  const current = boundary(0),
    after = +now >= current
  const start = after ? current : boundary(-1),
    end = after ? boundary(1) : current
  const projection = +now > start ? Math.round((used * (end - start)) / (+now - start)) : null
  const percent = limit ? (used / limit) * 100 : null
  return {
    used,
    limit,
    mode,
    percent,
    projection,
    days: Math.round((end - new Date(year, month, now.getDate()).getTime()) / DAY),
    warning:
      limit && projection !== null && projection > limit
        ? 'red'
        : limit && projection !== null && projection > limit * 0.9
          ? 'amber'
          : '',
  }
}

const storageKey = 'hello-world:traffic-preview:v1'
export function readCalibrations(): Record<string, Calibration> {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || '{}')
    return Object.fromEntries(
      Object.entries(data).flatMap(([id, entry]) => {
        if (!entry || typeof entry !== 'object') return []
        const patch = Object.fromEntries(
          Object.entries(entry).filter(([key, value]) =>
            key === 'traffic_mode'
              ? typeof value === 'string' && Object.hasOwn(trafficModes, value)
              : key === 'traffic_reset_day'
                ? validBytes(value) && value >= 1 && value <= 31
                : [...counterKeys, 'traffic_limit'].some((k) => k === key) && validBytes(value),
          ),
        )
        return Object.keys(patch).length ? [[id, patch]] : []
      }),
    )
  } catch {
    return {}
  }
}
export function saveCalibration(id: string, patch: Calibration | null) {
  const data = readCalibrations()
  const next = patch ? { ...data, [id]: { ...data[id], ...patch } } : data
  if (!patch) delete next[id]
  localStorage.setItem(storageKey, JSON.stringify(next))
  return next
}
