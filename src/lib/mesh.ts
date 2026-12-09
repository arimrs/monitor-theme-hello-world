import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchHistory, useVisible } from './api'
import { jsonObject } from './config'
import { calibrateBeaconsByRtt, cityRules, locateNode } from './geo'
import { finite, isId, pingSeries } from './protocol'
import type { Geo, History, MetaMap, Node, NodeMeta, Ping } from './types'

const hints: [RegExp, string, string?][] = [
  [/band\s*wagon|bwg|it7/i, 'IT7 / BandWagon', 'AS25820'],
  [/rack\s*nerd|colocrossing/i, 'ColoCrossing', 'AS36352'],
  [/green\s*cloud/i, 'GreenCloud', 'AS139341'],
  [/cloudleadinn/i, 'Cloudleadinn', 'AS202425'],
  [/inter\s*server/i, 'InterServer', 'AS19318'],
  [/v\.ps|xtom/i, 'xTom / V.ps', 'AS3204'],
  [/data\s*wave/i, 'Datawave', 'AS138997'],
  [/quick\s*srv/i, 'Quicksrv', 'AS49544'],
  [/light\s*layer/i, 'LightLayer', 'AS139317'],
  [/worldstream/i, 'Worldstream', 'AS49981'],
]

export function normalizeAsn(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  const raw = /^(?:AS\s*)?(\d+)$/i.exec(String(value).trim())?.[1]
  const number = Number(raw)
  return Number.isInteger(number) && number > 0 && number <= 4_294_967_295 ? `AS${number}` : ''
}

export function asnFor(node: Node, meta?: NodeMeta) {
  const hint = hints.find(([pattern]) => pattern.test(node.name))
  const asn = normalizeAsn(meta?.asn)
  return {
    asn: asn || hint?.[2] || '',
    org: meta?.asnOrg || (asn && asn !== hint?.[2] ? '' : hint?.[1]) || '',
    inferred: !asn && Boolean(hint?.[2]),
  }
}

export type Probe = {
  id: string
  name: string
  latest: number | null
  median: number | null
  band?: [number, number]
  loss: number
  windowLoss: number
  ts: number
  points: Ping[]
  step?: number
}
export function probeSummaries(history: History): Probe[] {
  return pingSeries(history.ping, history.probes).flatMap((series) => {
    const latest = series.points.reduce((a, b) => (a.ts > b.ts ? a : b))
    const readings = series.points
      .flatMap((point) => (point.latency === null ? [] : [point.latency]))
      .sort((a, b) => a - b)
    const middle = Math.floor(readings.length / 2)
    const median = readings.length
      ? (readings[middle] + readings[Math.floor((readings.length - 1) / 2)]) / 2
      : null
    const band: [number, number] | undefined =
      latest.band ?? (readings.length > 1 ? [readings[0], readings[readings.length - 1]] : undefined)
    const hubLoss = history.loss[series.id]
    return [
      {
        id: series.id,
        name: series.name,
        latest: latest.latency,
        median,
        band,
        loss: latest.loss ?? (latest.latency === null ? 100 : 0),
        windowLoss: finite(hubLoss)
          ? hubLoss
          : series.points.reduce((sum, point) => sum + (point.loss ?? 0), 0) / series.points.length,
        ts: latest.ts,
        points: series.points,
        step: history.step,
      },
    ]
  })
}

const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const managedMeshName = /^\[?mesh\]?\s+dst:(\d+)$/i
export function matchMeshNode(
  probe: Pick<Probe, 'id' | 'name'>,
  source: Node,
  nodes: Node[],
  mapping: Record<string, unknown>,
) {
  const explicit = [mapping[probe.id], mapping[probe.name]].find(isId)
  if (explicit !== undefined) {
    return String(explicit) === String(source.id)
      ? undefined
      : nodes.find((node) => String(node.id) === String(explicit))
  }
  const name = normalize(probe.name)
  const destination =
    managedMeshName.exec(name) ??
    /^\s*\[mesh\]\s*(?:dst|node|id|to)\s*[:=#-]?\s*(\d+)\b/i.exec(name) ??
    /^\s*(?:mesh\s*[-:_ ]?\s*)?(?:dst|target|node)\s*[:=#-]\s*(\d+)\b/i.exec(name)
  if (destination) {
    return nodes.find((node) => String(node.id) !== String(source.id) && String(node.id) === destination[1])
  }
  const labelled = name.startsWith('[mesh]')
  const bare = name.replace(/^\[mesh\]\s*/, '')
  const exact = nodes.filter(
    (node) => normalize(node.name) === bare || (labelled && normalize(meshTaskName(node.name)) === name),
  )
  if (exact.length === 1) return String(exact[0].id) === String(source.id) ? undefined : exact[0]
  if (exact.length > 1) return undefined
  const candidates = nodes
    .flatMap((node) => {
      const target = normalize(node.name)
      // For unmarked tasks accept a full node name with measurement descriptors.
      // Additional destination words (e.g. a city before a provider) need an explicit mapping.
      if (!labelled) {
        const context = bare
          .replace(target, ' ')
          .replace(
            /\b(?:check|connect|connection|direct|latency|link|measure|monitor|peer|probe|target|test|to|via|tcp|icmp|ping|vps|node|ipv[46])\b|目标|节点|延迟|探针|探测|互测|直连/gu,
            '',
          )
        if (/[\p{L}\p{N}]/u.test(context)) return []
      }
      return target &&
        new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapePattern(target)}(?:$|[^\\p{L}\\p{N}])`, 'u').test(bare)
        ? [{ node, length: target.length }]
        : []
    })
    .sort((a, b) => b.length - a.length)
  const best = candidates[0]
  return best && best.length !== candidates[1]?.length && String(best.node.id) !== String(source.id)
    ? best.node
    : undefined
}
export const meshTaskName = (name: string) => `[MESH] ${[...name.trim()].slice(0, 57).join('')}`
export const matchesMeshPrefix = (name: string) => /^\s*\[mesh\]/i.test(name)

export type MeshLink = {
  key: string
  source: Node
  target: Node
  probe: Probe
  sourceGeo?: Geo
  targetGeo?: Geo
  sourceAsn: string
  targetAsn: string
  reverse?: Probe
}

export function buildMesh(
  nodes: Node[],
  probesById: ReadonlyMap<string, Probe[]>,
  meta: MetaMap,
  rulesText: string,
  mappingText: string,
) {
  return buildFleetTopology(nodes, probesById, meta, rulesText, mappingText).links
}

export function buildFleetTopology(
  nodes: Node[],
  probesById: ReadonlyMap<string, Probe[]>,
  meta: MetaMap,
  rulesText: string,
  mappingText: string,
) {
  const rules = cityRules(rulesText)
  const mapping = jsonObject(mappingText)
  const locations = new Map(nodes.map((node) => [String(node.id), locateNode(node, meta[String(node.id)], rules)]))
  const peers = new Map(nodes.map((node) => [String(node.id), asnFor(node, meta[String(node.id)]).asn]))
  const pairs = new Map<string, MeshLink>()
  for (const source of nodes) {
    if (!source.online) continue
    const id = String(source.id)
    for (const probe of probesById.get(id) ?? []) {
      const target = matchMeshNode(probe, source, nodes, mapping)
      if (!target) continue
      const targetId = String(target.id)
      const key = JSON.stringify([id, targetId])
      const previous = pairs.get(key)
      if (previous) {
        const prevValid = previous.probe.latest !== null
        const currValid = probe.latest !== null
        if (prevValid && !currValid) continue
        if (prevValid === currValid) {
          const prevDst = /^\s*\[mesh\]\s*dst\s*:/i.test(previous.probe.name)
          const currDst = /^\s*\[mesh\]\s*dst\s*:/i.test(probe.name)
          if (prevDst && !currDst && previous.probe.ts >= probe.ts - 180) continue
          if (previous.probe.ts >= probe.ts) continue
        }
      }
      pairs.set(key, {
        key,
        source,
        target,
        probe,
        sourceAsn: peers.get(id) ?? '',
        targetAsn: peers.get(targetId) ?? '',
      })
    }
  }
  for (const link of pairs.values()) {
    link.reverse = pairs.get(JSON.stringify([String(link.target.id), String(link.source.id)]))?.probe
  }
  const links = [...pairs.values()]
  const geography = calibrateBeaconsByRtt(nodes, locations, links)
  for (const link of links) {
    link.sourceGeo = geography.get(String(link.source.id))
    link.targetGeo = geography.get(String(link.target.id))
  }
  return { links, geography }
}

export const latencyColor = (value: number | null, loss = 0) =>
  value === null || loss > 0
    ? 'red'
    : value < 50
      ? 'green'
      : value <= 120
        ? 'cyan'
        : value <= 220
          ? 'amber'
          : 'rose'
export const latencyText = (value: number | null | undefined) =>
  value === undefined ? '—' : value === null ? '超时' : `${Number(value.toFixed(1))} ms`
export const jitterText = (band?: [number, number]) => (band ? `${band[0]}–${band[1]} ms` : '—')
export const lossText = (value: number) => `${Number(value.toFixed(1))}%`

// A shared limiter keeps rapid visibility changes and refreshes from increasing concurrency.
const pending: (() => void)[] = []
let inFlight = 0
function runNext() {
  while (inFlight < 3 && pending.length) pending.shift()!()
}
export function withMeshSlot<T>(operation: () => Promise<T>, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const task = () => {
      signal?.removeEventListener('abort', cancel)
      if (signal?.aborted) {
        reject(signal.reason)
        return
      }
      inFlight++
      void Promise.resolve()
        .then(operation)
        .then(resolve, reject)
        .finally(() => {
          inFlight--
          runNext()
        })
    }
    const cancel = () => {
      const index = pending.indexOf(task)
      if (index >= 0) pending.splice(index, 1)
      reject(signal?.reason)
    }
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    signal?.addEventListener('abort', cancel, { once: true })
    pending.push(task)
    runNext()
  })
}
export function useMeshData(nodes: Node[], refresh: number, refreshKey: number, includeOffline = false) {
  const idsKey = JSON.stringify(
    nodes
      .filter((node) => includeOffline || node.online)
      .map((node) => String(node.id))
      .sort(),
  )
  const visible = useVisible()
  const cache = useRef(new Map<string, { when: number; probes: Probe[] }>())
  const lastRefresh = useRef(refreshKey)
  const [data, setData] = useState<{ probes: Map<string, Probe[]>; error: string }>({
    probes: new Map(),
    error: '',
  })
  useEffect(() => {
    const ids = JSON.parse(idsKey) as string[]
    const currentIds = new Set(ids)
    for (const key of cache.current.keys()) if (!currentIds.has(key)) cache.current.delete(key)
    if (!visible) return
    if (lastRefresh.current !== refreshKey) {
      lastRefresh.current = refreshKey
      for (const entry of cache.current.values()) entry.when = 0
    }
    let timeout: ReturnType<typeof setTimeout>
    let flush: ReturnType<typeof setTimeout> | undefined
    const controller = new AbortController()
    const signal = controller.signal
    const ttl = Math.max(30, refresh) * 1000
    const retryAfter = new Map<string, number>()
    const pollInterval = () => {
      const hasMeshSamples = ids.some((id) =>
        cache.current.get(id)?.probes.some(({ name }) => matchesMeshPrefix(name) || managedMeshName.test(name.trim())),
      )
      return ids.length >= 2 && !hasMeshSamples ? Math.min(15_000, ttl) : ttl
    }
    const due = (id: string, interval: number) =>
      Math.max((cache.current.get(id)?.when ?? 0) + interval, retryAfter.get(id) ?? 0)
    const tick = async () => {
      const now = Date.now()
      const interval = pollInterval()
      const stale = ids.filter((id) => due(id, interval) <= now)
      let error = ''
      const publish = () => {
        flush ??= setTimeout(() => {
          flush = undefined
          if (signal.aborted || document.hidden) return
          setData({
            probes: new Map([...cache.current].map(([id, entry]) => [id, entry.probes])),
            error,
          })
        }, 150)
      }
      await Promise.all(
        stale.map((id) =>
          withMeshSlot(() => fetchHistory(id, 1, 60, 'ping', signal), signal)
            .then((history) => {
              if (signal.aborted || document.hidden) return
              cache.current.set(id, { when: Date.now(), probes: probeSummaries(history) })
              retryAfter.delete(id)
              publish()
            })
            .catch((cause: unknown) => {
              if (signal.aborted || document.hidden) return
              retryAfter.set(id, Date.now() + ttl)
              error ||= (cause as Error)?.message || '无法刷新探针'
              publish()
            }),
        ),
      )
      if (signal.aborted || document.hidden) return
      if (!stale.length) publish()
      if (ids.length) {
        const nextInterval = pollInterval()
        const next = Math.min(...ids.map((id) => due(id, nextInterval))) - Date.now()
        timeout = setTimeout(tick, Math.max(250, next))
      }
    }
    void tick()
    return () => {
      controller.abort()
      clearTimeout(timeout)
      clearTimeout(flush)
    }
  }, [idsKey, refresh, refreshKey, visible])
  return useMemo(() => {
    const requested = new Set<string>(JSON.parse(idsKey))
    return { probes: new Map([...data.probes].filter(([id]) => requested.has(id))), error: data.error }
  }, [data, idsKey])
}

export const meanLatency = (probes?: Probe[]) => {
  const values = probes?.map((probe) => probe.latest).filter(finite) ?? []
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

export type MeshPair = {
  key: string
  link: MeshLink
  reverse?: MeshLink
  rtt: number | null
  availability: number
}

export function buildMeshPairs(links: MeshLink[]): MeshPair[] {
  const groups = new Map<string, MeshLink[]>()
  for (const link of links) {
    const key = JSON.stringify([String(link.source.id), String(link.target.id)].sort())
    groups.set(key, [...(groups.get(key) ?? []), link])
  }
  return [...groups].map(([key, [link, reverse]]) => {
    const readings = [link.probe.latest, reverse?.probe.latest].filter(finite)
    const availability = readings.length === 2 ? 100 - Math.max(link.probe.loss, reverse.probe.loss) : 0
    return {
      key,
      link,
      reverse,
      availability,
      rtt: readings.length === 2 ? (readings[0] + readings[1]) / 2 : null,
    }
  })
}

export function meshStats(pairs: MeshPair[], nodeCount: number) {
  const possible = (nodeCount * (nodeCount - 1)) / 2
  const readings = pairs.map((pair) => pair.rtt).filter(finite)
  return {
    possible,
    measured: pairs.filter((pair) => pair.reverse).length,
    average: readings.length ? readings.reduce((a, b) => a + b, 0) / readings.length : null,
    availability: possible ? pairs.reduce((sum, pair) => sum + pair.availability, 0) / possible : null,
  }
}

// Kruskal yields a minimum spanning forest when the responding fleet is partitioned.
export function backboneSpine(pairs: MeshPair[]) {
  const parents = new Map<string, string>()
  function root(id: string): string {
    const parent = parents.get(id)
    if (parent === undefined) return id
    const representative = root(parent)
    parents.set(id, representative)
    return representative
  }
  const edges = pairs
    .filter((pair) => pair.availability > 0 && pair.rtt !== null)
    .sort((a, b) => a.rtt! - b.rtt! || a.key.localeCompare(b.key))
  return edges.filter(({ link }) => {
    const a = root(String(link.source.id)),
      b = root(String(link.target.id))
    if (a === b) return false
    parents.set(a, b)
    return true
  })
}
