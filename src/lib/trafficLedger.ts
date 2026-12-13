import { safeKey, str, UNGROUPED, type Group } from './protocol'
import type { Id, Node } from './types'
import type { TrafficPatch } from './traffic'

export type TrafficLedgerEntry = {
  name: string
  group?: string
  totalRx: number
  totalTx: number
  monthKey: string
  monthRx: number
  monthTx: number
  retired?: boolean
  updatedAt: number
}
export type TrafficLedger = { baselineRx?: number; baselineTx?: number; nodes: Record<string, TrafficLedgerEntry> }
export type FleetTrafficSummary = {
  monthRx: number
  monthTx: number
  monthTotal: number
  totalRx: number
  totalTx: number
  allTimeTotal: number
  retiredCount: number
  retiredTotalBytes: number
  retiredMonthBytes: number
}
const storageKey = 'hello-world:traffic-ledger:v1'
const amount = (n: unknown) =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(n))) : 0
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export const currentMonthKey = (now = new Date()) =>
  new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 7)
export function parseTrafficLedger(raw: unknown): TrafficLedger {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!object(v)) return { nodes: {} }
    const entries = Object.entries(object(v.nodes) ? v.nodes : {}).flatMap(([id, e]) =>
      safeKey(id) && object(e)
        ? [
            [
              id,
              {
                name: str(e.name),
                group: str(e.group) || undefined,
                totalRx: amount(e.totalRx),
                totalTx: amount(e.totalTx),
                monthRx: amount(e.monthRx),
                monthTx: amount(e.monthTx),
                monthKey: /^\d{4}-(0[1-9]|1[012])$/.test(str(e.monthKey)) ? str(e.monthKey) : '',
                retired: e.retired === true,
                updatedAt: amount(e.updatedAt),
              },
            ],
          ]
        : [],
    )
    return {
      nodes: Object.fromEntries(entries),
      ...(v.baselineRx !== undefined && { baselineRx: amount(v.baselineRx) }),
      ...(v.baselineTx !== undefined && { baselineTx: amount(v.baselineTx) }),
    }
  } catch {
    return { nodes: {} }
  }
}
export function readLocalTrafficLedger() {
  try {
    return parseTrafficLedger(localStorage.getItem(storageKey))
  } catch {
    return { nodes: {} }
  }
}
export function writeLocalTrafficLedger(ledger: TrafficLedger) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(ledger))
  } catch {
    /* Storage unavailable */
  }
}
export function mergeLedgers(site: TrafficLedger, local: TrafficLedger): TrafficLedger {
  const nodes: TrafficLedger['nodes'] = Object.assign(Object.create(null), local.nodes)
  for (const [id, a] of Object.entries(site.nodes)) {
    const b = nodes[id]
    if (!b) {
      nodes[id] = a
      continue
    }
    const month = a.monthKey > b.monthKey ? a : b
    nodes[id] = {
      ...(a.updatedAt >= b.updatedAt ? a : b),
      totalRx: Math.max(a.totalRx, b.totalRx),
      totalTx: Math.max(a.totalTx, b.totalTx),
      monthKey: month.monthKey,
      monthRx: a.monthKey === b.monthKey ? Math.max(a.monthRx, b.monthRx) : month.monthRx,
      monthTx: a.monthKey === b.monthKey ? Math.max(a.monthTx, b.monthTx) : month.monthTx,
      retired: !!(a.retired || b.retired),
    }
  }
  return { ...local, ...site, nodes }
}
function liveEntry(n: Node, now: Date): TrafficLedgerEntry {
  return {
    name: n.name,
    group: str(n.group) || undefined,
    totalRx: amount(n.total_rx ?? n.metrics?.total_rx),
    totalTx: amount(n.total_tx ?? n.metrics?.total_tx),
    monthRx: amount(n.month_rx ?? n.metrics?.month_rx),
    monthTx: amount(n.month_tx ?? n.metrics?.month_tx),
    monthKey: /^\d{4}-\d{2}/.exec(str(n.month_start))?.[0] || currentMonthKey(now),
    retired: false,
    updatedAt: now.getTime(),
  }
}
export function reconcileTrafficLedger(
  ledger: TrafficLedger,
  liveNodes: Node[],
  loaded: boolean,
  now = new Date(),
) {
  let changed = false,
    retiredChanged = false
  if (!loaded || !liveNodes.length) return { ledger, changed, retiredChanged }
  const nodes = Object.assign(Object.create(null), ledger.nodes) as TrafficLedger['nodes']
  const ids = new Set<string>()
  for (const n of liveNodes) {
    const id = String(n.id)
    ids.add(id)
    const entry = liveEntry(n, now),
      prev = nodes[id]
    if (prev) {
      for (const k of ['totalRx', 'totalTx'] as const) entry[k] = Math.max(prev[k], entry[k])
      if (prev.monthKey === entry.monthKey)
        for (const k of ['monthRx', 'monthTx'] as const) entry[k] = Math.max(prev[k], entry[k])
      if (prev.retired) retiredChanged = true
      if (
        (Object.keys(entry) as (keyof TrafficLedgerEntry)[]).every(
          (k) => k === 'updatedAt' || entry[k] === prev[k],
        )
      )
        continue
    }
    changed = true
    nodes[id] = entry
  }
  for (const [id, e] of Object.entries(nodes))
    if (!ids.has(id) && !e.retired) {
      nodes[id] = { ...e, retired: true, updatedAt: now.getTime() }
      changed = retiredChanged = true
    }
  return { ledger: changed ? { ...ledger, nodes } : ledger, changed, retiredChanged }
}
export function applyCalibratedTrafficToLedger(
  ledger: TrafficLedger,
  nodeId: Id,
  patch: TrafficPatch,
): TrafficLedger {
  if (!Object.hasOwn(ledger.nodes, nodeId)) return ledger
  const prev = ledger.nodes[nodeId]
  const entry = { ...prev, updatedAt: Date.now() }
  for (const [src, dst] of [
    ['month_rx', 'monthRx'],
    ['month_tx', 'monthTx'],
    ['total_rx', 'totalRx'],
    ['total_tx', 'totalTx'],
  ] as const)
    if (patch[src] !== undefined) entry[dst] = amount(patch[src])
  return { ...ledger, nodes: { ...ledger.nodes, [nodeId]: entry } }
}
export function summarizeFleetTraffic(
  ledger: TrafficLedger,
  scopedLiveNodes: Node[],
  groupFilter: Group,
  now = new Date(),
): FleetTrafficSummary {
  let totalRx = groupFilter === null ? amount(ledger.baselineRx) : 0,
    totalTx = groupFilter === null ? amount(ledger.baselineTx) : 0,
    monthRx = 0,
    monthTx = 0,
    retiredCount = 0,
    retiredTotalBytes = 0,
    retiredMonthBytes = 0
  const ids = new Set(scopedLiveNodes.map((n) => String(n.id)))
  for (const n of scopedLiveNodes) {
    const e = Object.hasOwn(ledger.nodes, n.id) ? ledger.nodes[n.id] : liveEntry(n, now)
    totalRx += e.totalRx
    totalTx += e.totalTx
    monthRx += e.monthRx
    monthTx += e.monthTx
  }
  for (const [id, e] of Object.entries(ledger.nodes)) {
    if (
      ids.has(id) ||
      !e.retired ||
      (groupFilter !== null && (groupFilter === UNGROUPED ? !!e.group : e.group !== groupFilter))
    )
      continue
    totalRx += e.totalRx
    totalTx += e.totalTx
    retiredCount++
    retiredTotalBytes += e.totalRx + e.totalTx
    if (e.monthKey === currentMonthKey(now)) {
      monthRx += e.monthRx
      monthTx += e.monthTx
      retiredMonthBytes += e.monthRx + e.monthTx
    }
  }
  return {
    totalRx,
    totalTx,
    monthRx,
    monthTx,
    allTimeTotal: totalRx + totalTx,
    monthTotal: monthRx + monthTx,
    retiredCount,
    retiredTotalBytes,
    retiredMonthBytes,
  }
}
