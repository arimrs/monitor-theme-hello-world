import { useMemo, useState } from 'react'
import { Activity, ArrowDown, ArrowLeftRight, ArrowUp, ArrowUpRight, Radar, Search } from 'lucide-react'
import { categoryFor } from '../lib/backhaul'
import { lossLabel, rttLabel, summarizeLatency } from '../lib/cardLatency'
import { cityRules, nodeGeo, withPopCodes } from '../lib/geo'
import { resolveLookingGlassUrl } from '../lib/lookingGlass'
import { asnFor, matchMeshNode, useMeshData, type MeshLink, type Probe } from '../lib/mesh'
import { bytes, flag, str } from '../lib/protocol'
import {
  computeRouteTrace,
  haversineKm,
  parseRouteHops,
  serializeHopKey,
  type RouteTrace,
} from '../lib/routing'
import type { Config, Geo, Id, MetaMap, Node } from '../lib/types'
import { LatencyStrips } from './LatencyStrips'
import { CopyButton, ExternalLookingGlass } from './LookingGlassExternal'
import { AsnBadge, NodeStatus } from './NodeList'
import { Chip, Glass } from './UI'

const pairKey = (from: Id, to: Id) => JSON.stringify([String(from), String(to)])
const noProbes: Probe[] = []
type HubData = {
  nodes: Node[]
  meta: MetaMap
  probes: ReadonlyMap<string, Probe[]>
  links: MeshLink[]
  routes: ReadonlyMap<string, RouteTrace>
  locations: ReadonlyMap<string, Geo & { pop: string }>
  config: Config
  mapping: Record<string, unknown>
  refresh: number
  error: string
}

function NodePicker({
  label,
  nodes,
  value,
  onChange,
  locations,
}: {
  label: string
  nodes: Node[]
  value: string
  onChange: (value: string) => void
  locations: HubData['locations']
}) {
  return (
    <label className="lg-picker">
      <span className="input-label">{label}</span>
      <select className="control" value={value} onChange={(event) => onChange(event.target.value)}>
        {!value && (
          <option value="" disabled>
            请选择节点
          </option>
        )}
        {nodes.map((node) => {
          const id = String(node.id)
          const pop = locations.get(id)?.pop
          return (
            <option key={id} value={id}>
              {flag(node.country)} {pop ? `${pop} · ` : ''}
              {node.name}
            </option>
          )
        })}
      </select>
    </label>
  )
}

function HubDiagnostics({
  node,
  nodes,
  meta,
  probes,
  links,
  routes,
  locations,
  config,
  mapping,
  refresh,
  error,
}: HubData & {
  node: Node
}) {
  const [peerId, setPeerId] = useState('')
  const [query, setQuery] = useState('')
  const id = String(node.id)
  const peers = nodes.filter((item) => String(item.id) !== id)
  const peer =
    peers.find((item) => String(item.id) === peerId) ?? peers.find((item) => item.online) ?? peers[0]
  const offline = useMeshData(
    [node, peer].filter((item): item is Node => !!item && !item.online),
    config.meshRefreshSec,
    refresh,
    true,
  )
  const probeMap = (source: Node) => (source.online ? probes : offline.probes).get(String(source.id))
  const current = probeMap(node)
  const tasks = current ?? noProbes
  const filter = query.trim().toLowerCase()
  const publicProbes: Probe[] = []
  const meshProbes: Probe[] = []
  for (const probe of tasks) {
    if (!probe.name.toLowerCase().includes(filter) && !probe.id.toLowerCase().includes(filter)) continue
    const group = categoryFor(probe, node, nodes, mapping) === 'mesh' ? meshProbes : publicProbes
    group.push(probe)
  }

  const directionalProbe = (from: Node, to: Node) => {
    const link = links.find((item) => item.key === pairKey(from.id, to.id))
    return (
      link?.probe ??
      probeMap(from)
        ?.filter((probe) => matchMeshNode(probe, from, nodes, mapping)?.id === to.id)
        .reduce<Probe | undefined>((best, probe) => (!best || probe.ts > best.ts ? probe : best), undefined)
    )
  }
  const forward = peer && directionalProbe(node, peer)
  const reverse = peer && directionalProbe(peer, node)
  const sourceGeo = locations.get(id)
  const targetGeo = peer && locations.get(String(peer.id))
  const distance = sourceGeo && targetGeo ? Math.round(haversineKm(sourceGeo, targetGeo)) : undefined
  const trace =
    peer &&
    (routes.get(pairKey(id, peer.id)) ??
      (forward
        ? computeRouteTrace(
            {
              key: pairKey(id, peer.id),
              source: node,
              target: peer,
              sourceGeo,
              targetGeo,
              sourceAsn: asnFor(node, meta[id]).asn,
              targetAsn: asnFor(peer, meta[String(peer.id)]).asn,
              probe: forward,
              reverse,
            },
            links,
            meta,
            parseRouteHops(config.routeHopsJson),
          )
        : undefined))
  const configuredHops = peer && !trace ? parseRouteHops(config.routeHopsJson) : undefined
  const hops =
    trace?.hops ??
    (peer && configuredHops
      ? (configuredHops[serializeHopKey(id, peer.id)] ?? configuredHops[`${id}-${peer.id}`])
      : undefined)
  const traceLabel = hops && (!trace || trace.source === 'measured') ? '已配置城市跳点' : '估算城市跳点'
  const kmText = distance === undefined ? '—' : `${distance.toLocaleString('zh-CN')} km`
  const directions = peer
    ? [
        { label: '去程', from: node, to: peer, probe: forward },
        { label: '回程', from: peer, to: node, probe: reverse },
      ]
    : []
  const report = () =>
    [
      '# Looking Glass 诊断报告',
      `${node.name} · ${sourceGeo?.pop ?? '—'} · ${sourceGeo?.city ?? '—'} · ${asnFor(node, meta[id]).asn || '—'} · ${node.online ? '在线' : '离线'}`,
      `生成时间: ${new Date().toISOString()}`,
      '',
      ...tasks.map((probe) => {
        const { latest, min, avg, max, jitter, loss } = summarizeLatency(probe.points, probe.step)
        return `- ${probe.name} [${probe.id}] | RTT ${rttLabel(latest)} | 最小/平均/最大 ${[min, avg, max].map((value) => rttLabel(value ?? undefined)).join(' / ')} | 抖动 ${rttLabel(jitter ?? undefined)} | 丢包 ${lossLabel(loss)}`
      }),
      ...(tasks.length ? [] : ['当前无探测样本']),
      ...(peer
        ? [
            '',
            `## ${node.name} ⇄ ${peer.name} · 大圆距离 ${kmText}`,
            ...directions.map(
              ({ label, probe }) =>
                `- ${label}: ${rttLabel(probe?.latest)} · 近 1 小时丢包 ${lossLabel(probe?.windowLoss)}`,
            ),
            ...(hops?.length ? [`- ${traceLabel}: ${hops.map((hop) => hop.city).join(' → ')}`] : []),
          ]
        : []),
    ].join('\n')
  const historyError = node.online ? error : offline.error

  return (
    <div className="lg-diagnostics">
      <Glass className="lg-panel lg-trace">
        <div className="lg-section-head">
          <div>
            <h2>
              <ArrowLeftRight size={17} /> 节点间路由追踪
            </h2>
            <p>
              {peer ? `${sourceGeo?.pop ?? node.name} ⇄ ${targetGeo?.pop ?? peer.name}` : '当前无可选对端'}
            </p>
          </div>
          {peer && (
            <NodePicker
              label="对端节点"
              nodes={peers}
              value={String(peer.id)}
              onChange={setPeerId}
              locations={locations}
            />
          )}
        </div>
        {peer && (
          <>
            <div className="lg-route-readings">
              {directions.map(({ label, from, to, probe }) => (
                <div key={label}>
                  <small title={`${from.name} → ${to.name}`}>{label} RTT</small>
                  <strong>{rttLabel(probe?.latest)}</strong>
                  <span>近 1 小时丢包 {lossLabel(probe?.windowLoss)}</span>
                </div>
              ))}
              <div>
                <small>大圆距离</small>
                <strong>{kmText}</strong>
              </div>
            </div>
            {hops?.length ? (
              <div className="lg-hop-trace">
                <div>
                  <span>{traceLabel}</span>
                  {trace?.source === 'inferred' && <small>{trace.corridorName}</small>}
                </div>
                <ol>
                  {hops.map((hop, index) => (
                    <li key={index}>
                      <small>{index + 1}</small>
                      {hop.city}
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <p className="lg-empty">暂无去程城市跳点。可在主题工坊配置路由跳点。</p>
            )}
          </>
        )}
      </Glass>
      <section className="lg-tasks" aria-labelledby="lg-probes">
        <div className="lg-section-head">
          <div>
            <h2 id="lg-probes">
              <Activity size={17} /> 实时探测
            </h2>
            <p>{tasks.length ? `${tasks.length} 项任务 · 最近 20 个时间桶` : 'Hub 探测历史'}</p>
          </div>
          <div className="lg-controls">
            <label className="search">
              <Search size={15} />
              <input
                type="search"
                aria-label="筛选探测目标"
                placeholder="任务名或 ID"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <CopyButton text={report}>复制诊断报告</CopyButton>
          </div>
        </div>
        <div className="lg-probe-groups">
          {[
            { name: '三网与公网探测', list: publicProbes },
            { name: '节点间全互联路由', list: meshProbes },
          ].map(({ name, list }) => (
            <Glass className="lg-panel lg-probe-group" key={name}>
              <h3>
                {name}
                <span>{list.length}</span>
              </h3>
              {list.map((probe) => (
                <LatencyStrips key={probe.id} label={probe.name} probe={probe} details />
              ))}
              {!list.length && (
                <p className="lg-empty" role="status">
                  {!current
                    ? historyError
                      ? '探测历史暂时不可用，稍后会自动重试。'
                      : '正在读取探测历史…'
                    : filter
                      ? '没有匹配的探测任务'
                      : '暂无探测样本'}
                </p>
              )}
            </Glass>
          ))}
        </div>
      </section>
    </div>
  )
}

export function LookingGlass({
  id,
  loaded,
  onNode,
  urls,
  ...hub
}: Omit<HubData, 'locations'> & {
  id: string | null
  loaded: boolean
  onNode: (id: Id) => void
  urls: Record<string, unknown>
}) {
  const [tab, setTab] = useState<'hub' | 'external'>('hub')
  const { nodes, meta } = hub
  const locations = usePopLocations(nodes, meta, hub.config.cityRulesText)
  const node =
    nodes.find((item) => String(item.id) === id) ??
    (id === null ? (nodes.find((item) => item.online) ?? nodes[0]) : undefined)
  const nodeId = node ? String(node.id) : ''
  const geo = locations.get(nodeId)
  const as = node ? asnFor(node, meta[nodeId]) : undefined
  const asn = as?.asn
  const url = node && resolveLookingGlassUrl(node.id, str(node.public_remark), urls)

  return (
    <div className="lg-page">
      <Glass className="lg-panel lg-identity">
        <div className="lg-identity-top">
          <h1>
            <Radar size={28} /> Looking Glass
          </h1>
          {!!nodes.length && (
            <NodePicker
              label="诊断节点"
              nodes={nodes}
              value={nodeId}
              onChange={onNode}
              locations={locations}
            />
          )}
        </div>
        {node ? (
          <div className="lg-node-identity">
            <div className="node-flag" aria-label={str(node.country) || '地区未知'}>
              {flag(node.country)}
            </div>
            <div className="lg-node-name">
              <strong>{node.name}</strong>
              <div className="node-tags">
                <Chip>{geo?.pop ?? (str(node.country).toUpperCase() || 'POP —')}</Chip>
                <span>{geo?.city ?? meta[nodeId]?.city ?? '城市未知'}</span>
                <AsnBadge node={node} meta={meta[nodeId]} />
                <NodeStatus node={node} />
              </div>
              {as?.org && <small>{as.org}</small>}
            </div>
            <div className="lg-node-network">
              <div className="lg-rates">
                <span>
                  <ArrowDown size={14} /> {bytes(node.metrics?.net_rx, true)}
                </span>
                <span>
                  <ArrowUp size={14} /> {bytes(node.metrics?.net_tx, true)}
                </span>
              </div>
              {asn && (
                <div className="lg-as-links" aria-label="ASN 查询">
                  {[
                    ['bgp.tools', `https://bgp.tools/as/${asn.slice(2)}`],
                    ['PeeringDB', `https://www.peeringdb.com/net?asn=${asn.slice(2)}`],
                    ['BGP.HE.NET', `https://bgp.he.net/${asn}`],
                  ].map(([label, href]) => (
                    <a key={label} href={href} target="_blank" rel="noopener noreferrer">
                      {label}
                      <ArrowUpRight size={11} />
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="lg-empty" role="status">
            {loaded ? (id ? '找不到此节点，请选择可见节点。' : '当前没有可见节点。') : '正在加载节点…'}
          </p>
        )}
      </Glass>
      {node && (
        <>
          <div className="segmented lg-tabs" aria-label="Looking Glass 功能">
            <button aria-pressed={tab === 'hub'} onClick={() => setTab('hub')}>
              实时探测与路由诊断
            </button>
            <button aria-pressed={tab === 'external'} onClick={() => setTab('external')}>
              访客端延迟测试与外部 LG
            </button>
          </div>
          {tab === 'hub' ? (
            <HubDiagnostics key={nodeId} node={node} locations={locations} {...hub} />
          ) : (
            <ExternalLookingGlass key={`${nodeId}:${url}`} url={url} />
          )}
        </>
      )}
    </div>
  )
}

function usePopLocations(nodes: Node[], meta: MetaMap, cityRulesText: string) {
  return useMemo(() => {
    const rules = cityRules(cityRulesText)
    const positions = nodes.flatMap((node) => {
      const geo = nodeGeo(node, meta[String(node.id)], rules)
      return geo ? [{ node, geo }] : []
    })
    return new Map(withPopCodes(positions).map(({ node, geo, pop }) => [String(node.id), { ...geo, pop }]))
  }, [nodes, meta, cityRulesText])
}
