import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Activity, ArrowDown, ArrowLeftRight, ArrowUp, ArrowUpRight, LoaderCircle, Play, Radar, Search, Terminal } from 'lucide-react'
import { categoryFor } from '../lib/backhaul'
import { lossLabel, rttLabel, summarizeLatency } from '../lib/cardLatency'
import { cityRules, formatGeoLocation, nodeGeo, withPopCodes } from '../lib/geo'
import { isLiveResult, liveTaskPort, liveTaskTarget, liveTasks, resolveLookingGlassUrl, runLiveTask, type LiveResult, type LiveTask } from '../lib/lookingGlass'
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
const historyKey = 'hello-world:lg-history'
const fallbackTargets = [
  ['lg-probes', 'Hub 实测探针列表'],
  ['lg-http', '访客 HTTP 测速'],
  ['lg-command', '命令生成器'],
] as const
type FallbackTarget = (typeof fallbackTargets)[number][0]

function readTaskHistory(): LiveResult[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(historyKey) ?? '[]')
    return Array.isArray(saved) ? saved.filter(isLiveResult).slice(0, 5) : []
  } catch {
    return []
  }
}

function LookingGlassTasks({ node, nodes, url, onFallback }: {
  node: Node
  nodes: Node[]
  url?: string
  onFallback: (anchor: FallbackTarget) => void
}) {
  const [task, setTask] = useState<LiveTask>('ping')
  const [target, setTarget] = useState('')
  const [portText, setPort] = useState('443')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const [result, setResult] = useState<LiveResult>()
  const [history, setHistory] = useState(readTaskHistory)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const host = liveTaskTarget(target)
  const port = task === 'tcping' ? liveTaskPort(portText) : undefined
  const badPort = task === 'tcping' && port === undefined
  const availableSource = node.online && node.public !== false
  const nodeName = (id: Id) => nodes.find((item) => String(item.id) === String(id))?.name ?? String(id)

  const run = async (event: FormEvent) => {
    event.preventDefault()
    if (!host || badPort || !availableSource || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setMessage('')
    setUnavailable(false)
    setResult(undefined)
    try {
      const response = await runLiveTask({ nodeId: node.id, task, target: host, port }, controller.signal)
      if (controller.signal.aborted) return
      if (response) {
        setResult(response)
        const next = [response, ...history].slice(0, 5)
        setHistory(next)
        try {
          sessionStorage.setItem(historyKey, JSON.stringify(next))
        } catch {
          /* History remains available while the panel is open. */
        }
      } else {
        setUnavailable(true)
      }
    } catch (error) {
      if (!controller.signal.aborted) setMessage((error as Error).message)
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setBusy(false)
      }
    }
  }
  const cancel = () => {
    pending.current?.abort()
    pending.current = null
    setBusy(false)
    setMessage('已取消等待任务结果。')
  }

  return (
    <Glass className="lg-panel lg-live" aria-labelledby="lg-live-heading">
      <div className="lg-section-head">
        <h2 id="lg-live-heading"><Terminal size={19} /> 实时网络诊断任务 <small>Looking Glass Tasks</small></h2>
      </div>
      <form className="lg-live-form" onSubmit={(event) => void run(event)}>
        <div className="segmented" role="group" aria-label="任务类型">
          {(Object.keys(liveTasks) as LiveTask[]).map((item) => (
            <button key={item} type="button" disabled={busy} aria-pressed={task === item} onClick={() => setTask(item)}>{liveTasks[item]}</button>
          ))}
        </div>
        <div className="lg-live-inputs">
          <label className="lg-picker">
            <span className="input-label">目标 IP 或域名</span>
            <input className="control" value={target} placeholder="1.1.1.1 或 cloudflare.com"
              aria-invalid={!!target && !host} disabled={busy} maxLength={255} autoCapitalize="off" autoComplete="off" spellCheck={false}
              onChange={(event) => setTarget(event.target.value)} />
          </label>
          {task === 'tcping' && <label className="lg-picker lg-live-port">
            <span className="input-label">端口</span>
            <input className="control" value={portText} aria-invalid={badPort} disabled={busy}
              inputMode="numeric" placeholder="443" onChange={(event) => setPort(event.target.value)} />
          </label>}
          <div className="lg-controls">
            <button type="submit" className="control lg-primary" disabled={busy || !availableSource || !host || badPort}>
              {busy ? <LoaderCircle className="lg-spinner" size={15} /> : <Play size={15} />}
              {busy ? '执行中…' : '执行任务 / Run'}
            </button>
            {busy && <button type="button" className="control" onClick={cancel}>取消</button>}
          </div>
        </div>
        {(!availableSource || !!target && !host || badPort) && <p className="lg-empty">
          {!availableSource ? '请选择在线的公开节点。' : !host ? '请输入公网 IP 或完整域名。' : '端口须为 1–65535 的整数。'}
        </p>}
      </form>
      {message && <p className="lg-empty" role="status">{message}</p>}
      {unavailable && (
        <div className="lg-live-notice">
          <p role="status">此站点暂未提供实时命令。执行任务需要可选的 <code>/api/lg/run</code> 服务，也可使用外部 Looking Glass。</p>
          <div className="lg-controls">
            {fallbackTargets.map(([anchor, label]) => <button type="button" className="control" key={anchor} onClick={() => onFallback(anchor)}>{label}</button>)}
            {url && <a className="control" href={url} target="_blank" rel="noopener noreferrer">打开外部 LG <ArrowUpRight size={13} /></a>}
          </div>
        </div>
      )}
      {result && (
        <div className="lg-live-result">
          <div className="lg-controls" aria-label="执行详情">
            <Chip>{nodeName(result.nodeId)}</Chip>
            <code className="chip lg-live-command" title={result.command}>{result.command}</code>
            <Chip>{result.durationMs} ms</Chip>
            <Chip tone={result.ok ? 'green' : 'amber'}>{result.exitCode === undefined ? result.ok ? '成功' : '未成功' : `退出码 ${result.exitCode}`}</Chip>
            <CopyButton key={result.output} text={result.output}>复制输出 / Copy Output</CopyButton>
          </div>
          <pre tabIndex={0} aria-label="任务输出">{result.output || '—'}</pre>
          {result.summary && <p className="lg-empty">{result.summary}</p>}
        </div>
      )}
      {!!history.length && <details className="lg-live-history" open>
        <summary>最近任务 ({history.length}/5)</summary>
        <ul>{history.map((item, index) => <li key={index}>
          <button type="button" disabled={busy} onClick={() => setResult(item)} title={item.target}>
            <span>{liveTasks[item.task]}</span><span className="geo-label">{item.target}</span><small>{item.durationMs} ms</small>
          </button>
        </li>)}</ul>
      </details>}
    </Glass>
  )
}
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
      `${node.name} · ${sourceGeo?.pop ?? '—'} · ${formatGeoLocation(sourceGeo?.city, node.country) || '—'} · ${asnFor(node, meta[id]).asn || '—'} · ${node.online ? '在线' : '离线'}`,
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
              <Activity size={17} /> Hub 实测探针列表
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
  const [fallback, setFallback] = useState<{ anchor: FallbackTarget }>()
  useEffect(() => {
    if (!fallback) return
    const target = document.getElementById(fallback.anchor)
    target?.scrollIntoView({ block: 'start' })
  }, [fallback])
  const openFallback = (anchor: FallbackTarget) => {
    setTab(anchor === 'lg-probes' ? 'hub' : 'external')
    setFallback({ anchor })
  }
  const { nodes, meta } = hub
  const locations = usePopLocations(nodes, meta, hub.config.cityRulesText)
  const node =
    nodes.find((item) => String(item.id) === id) ??
    (id === null ? (nodes.find((item) => item.online) ?? nodes[0]) : undefined)
  const nodeId = node ? String(node.id) : ''
  const geo = locations.get(nodeId)
  const location = formatGeoLocation(geo?.city ?? meta[nodeId]?.city, node?.country)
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
              label="源节点 / Source Node"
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
                {location && <span className="geo-label" title={location}>{location}</span>}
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
          <LookingGlassTasks key={nodeId} node={node} nodes={nodes} url={url} onFallback={openFallback} />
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
