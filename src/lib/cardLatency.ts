import { carrierName, probeCategory, type Category } from './backhaul'
import type { Probe } from './mesh'
import type { Ping } from './types'

export const stripLength = 20
const maxRules = 6

type Rule = { label?: string; target: string }
type NamedProbe = Pick<Probe, 'id' | 'name'>
export type LatencyRow<T = Probe> = { label: string; probe?: T }
export type LatencyBucket = { ts: number; rtt: number | null; loss: number }

const defaultCarrierSpecs: Array<{ key: 'ct' | 'cm' | 'cu'; prefer: RegExp }> = [
  { key: 'ct', prefer: /上海|shanghai/i },
  { key: 'cm', prefer: /广东|guangdong/i },
  { key: 'cu', prefer: /北京|beijing/i },
]

const isIPv6Probe = (name: string) => /ipv6|\bv6\b/i.test(name)

function pickPreferredProbe<T extends NamedProbe>(candidates: T[], prefer?: RegExp): T | undefined {
  if (!candidates.length) return undefined
  const v4 = candidates.filter((probe) => !isIPv6Probe(probe.name))
  const pool = v4.length ? v4 : candidates
  return (prefer ? pool.find((probe) => prefer.test(probe.name)) : undefined) ?? pool[0]
}

export function parseCardLatencyRules(text: string): Rule[] {
  return text
    .split(/[\r\n,，]+/)
    .flatMap((entry) => {
      const separator = entry.indexOf('=')
      const label = separator < 0 ? undefined : entry.slice(0, separator).trim() || undefined
      const target = entry.slice(separator + 1).trim()
      return target ? [{ label, target }] : []
    })
    .slice(0, maxRules)
}

export function cardLatencyRows<T extends NamedProbe>(
  rules: Rule[],
  probes: T[],
  category: (probe: T) => Category = (probe) => probeCategory(probe.name),
): LatencyRow<T>[] {
  if (rules.length) {
    return rules.slice(0, maxRules).map(({ label, target }) => {
      const keyword = target.toLowerCase()
      const probe =
        probes.find((item) => item.id === target) ??
        probes.find((item) => item.name.toLowerCase().includes(keyword))
      return { label: label ?? probe?.name ?? target, probe }
    })
  }
  const classified = probes.map((probe) => ({ probe, category: category(probe) }))
  const publicProbes = classified.filter((row) => row.category !== 'mesh')
  const defaults = defaultCarrierSpecs.map(({ key, prefer }) => ({
    label: carrierName[key],
    probe: pickPreferredProbe(
      classified.filter((row) => row.category === key).map((row) => row.probe),
      prefer,
    ),
  }))
  const apple = pickPreferredProbe(
    publicProbes.filter(({ probe }) => /apple/i.test(probe.name)).map(({ probe }) => probe),
    /ipv4|static/i,
  )
  if (apple) defaults.push({ label: apple.name, probe: apple })
  return defaults.some((row) => row.probe) || !publicProbes.length
    ? defaults
    : publicProbes.slice(0, 3).map(({ probe }) => ({ label: probe.name, probe }))
}

export function rttStats(values: Array<number | null>) {
  let min: number | null = null
  let max: number | null = null
  let avg = 0
  let count = 0
  let jitter = 0
  let pairs = 0
  let previous: number | null = null
  for (const value of values) {
    if (value !== null) {
      min = min === null ? value : Math.min(min, value)
      max = max === null ? value : Math.max(max, value)
      count++
      avg += (value - avg) / count
      if (previous !== null) {
        pairs++
        jitter += (Math.abs(value - previous) - jitter) / pairs
      }
    }
    previous = value
  }
  return { min, max, avg: count ? avg : null, jitter: pairs ? jitter : null }
}

const pointLoss = (point: Ping) => point.loss ?? (point.latency === null ? 100 : 0)
const averageLoss = (points: Ping[]) =>
  points.length ? points.reduce((sum, point) => sum + pointLoss(point), 0) / points.length : undefined

function inferStep(points: Ping[]) {
  const gaps = points
    .slice(1)
    .map((point, i) => point.ts - points[i].ts)
    .filter((gap) => Number.isFinite(gap) && gap > 0)
    .sort((a, b) => a - b)
  return gaps[Math.floor((gaps.length - 1) / 2)] ?? 60
}

export function summarizeLatency(points: Ping[] = [], step?: number) {
  const sorted = points.filter((p) => Number.isFinite(p.ts) &&
    (p.latency === null || (Number.isFinite(p.latency) && p.latency >= 0))).sort((a, b) => a.ts - b.ts)
  const width = step && Number.isFinite(step) && step > 0 ? step : inferStep(sorted)
  const end = sorted.at(-1)?.ts ?? 0
  const groups = Array.from({ length: stripLength }, () => [] as Ping[])
  const recent: Ping[] = []
  for (const point of sorted) {
    const gap = end - point.ts
    if (gap >= stripLength * width) continue
    const offset = Math.min(stripLength - 1, Math.floor(gap / width))
    groups[stripLength - 1 - offset].push(point)
    recent.push(point)
  }
  const buckets = groups.map((group): LatencyBucket | undefined => {
    const latest = group.at(-1)
    if (!latest) return undefined
    return {
      ts: latest.ts,
      rtt: rttStats(group.map((point) => point.latency)).avg,
      loss: averageLoss(group)!,
    }
  })
  const stats = rttStats(recent.map((point) => point.latency))
  for (const { band } of recent) {
    if (!band) continue
    stats.min = Math.min(stats.min ?? band[0], band[0])
    stats.max = Math.max(stats.max ?? band[1], band[1])
  }
  return { latest: recent.at(-1)?.latency, loss: averageLoss(recent), buckets, ...stats }
}

export const rttLabel = (rtt: number | null | undefined) =>
  rtt === undefined ? '—' : rtt === null ? '超时' : `${Number(rtt.toFixed(1))}ms`
export const lossLabel = (loss: number | undefined) => (loss === undefined ? '—' : `${loss.toFixed(1)}%`)
export const rttTone = (rtt: number | null | undefined) =>
  rtt === undefined ? 'empty' : rtt === null || rtt > 180 ? 'bad' : rtt < 80 ? 'good' : 'warn'
export const lossTone = (loss: number | undefined) =>
  loss === undefined ? 'empty' : loss > 5 ? 'bad' : loss > 1 ? 'warn' : 'low'
export const bucketLossTone = (loss: number | undefined) =>
  loss === undefined ? 'empty' : loss > 10 ? 'bad' : loss > 0 ? 'warn' : 'good'
