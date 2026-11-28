import { memo, useMemo } from 'react'
import { trafficForecast, trafficModes } from '../lib/traffic'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Cpu,
  HardDrive,
  MemoryStick,
  Network,
  Server,
  Workflow,
} from 'lucide-react'
import { categoryFor } from '../lib/backhaul'
import { cardLatencyRows, type parseCardLatencyRules } from '../lib/cardLatency'
import { currency, expiryLabel, type Finance } from '../lib/finance'
import { lookingGlassPath, remarkWithoutLookingGlass } from '../lib/lookingGlass'
import { asnFor, latencyText, meanLatency, type Probe } from '../lib/mesh'
import { amount, bytes, duration, finite, flag, lastSeenAgo, percentage, str } from '../lib/protocol'
import type { BillingVisibility, MetaMap, Node, NodeMeta } from '../lib/types'
import { NodeFinance } from './FinanceSummaryBar'
import { LatencyStrips } from './LatencyStrips'
import { Bar, Chip, Glass } from './UI'

export const sortOptions = [
  ['hub', '默认顺序'],
  ['cpu', 'CPU 使用率'],
  ['memory', '内存使用率'],
  ['speed', '实时网速'],
  ['value', '剩余价值'],
  ['expiry', '到期天数'],
  ['latency', '探针时延'],
] as const

export function memoryPercent(node: Node) {
  return percentage(node.metrics?.mem_used, node.metrics?.mem_total)
}
export function loadPercent(node: Node) {
  const cpu = node.metrics?.cpu
  return finite(cpu) ? Math.max(0, Math.min(100, cpu)) : null
}

function status(node: Node) {
  if (!node.online) return { tone: 'rose', label: '离线', hint: lastSeenAgo(node) }
  if (!node.metrics) return { tone: 'amber', label: '等待上报', hint: null }
  if (loadPercent(node) === null || memoryPercent(node) === null)
    return { tone: 'amber', label: '指标不可用', hint: null }
  return { tone: 'green', label: '在线', hint: null }
}
export function NodeStatus({ node }: { node: Node }) {
  const state = status(node)
  return (
    <Chip tone={state.tone}>
      <span className={`signal-dot ${state.tone === 'green' ? 'active-signal' : ''}`} />
      {state.label}
      {state.hint !== null && <span className="status-time">{duration(state.hint)}</span>}
    </Chip>
  )
}
export function AsnBadge({ node, meta }: { node: Node; meta?: NodeMeta }) {
  const peer = asnFor(node, meta)
  if (!peer.asn) return null
  return (
    <Chip
      tone="violet"
      title={[peer.org, peer.inferred ? '厂商提示，待核实' : '节点 ASN'].filter(Boolean).join(' · ')}
    >
      {peer.asn}
      {peer.inferred && <sup>≈</sup>}
    </Chip>
  )
}

export function LiveGauges({ node }: { node: Node }) {
  const data = node.metrics
  const gauges = [
    {
      label: 'CPU',
      color: 'var(--accent)',
      icon: Cpu,
      value: loadPercent(node),
      detail: finite(node.cpu_cores) && node.cpu_cores > 0 ? `${node.cpu_cores} 核` : '',
    },
    {
      label: '内存',
      color: 'var(--cyan)',
      icon: MemoryStick,
      value: memoryPercent(node),
      detail: finite(data?.mem_total) ? bytes(data.mem_total) : '',
    },
    {
      label: '磁盘',
      color: 'var(--blue)',
      icon: HardDrive,
      value: percentage(data?.disk_used, data?.disk_total),
      detail: finite(data?.disk_total) ? bytes(data.disk_total) : '',
    },
    {
      label: 'Swap',
      color: 'var(--rose)',
      icon: LayersIcon,
      value: percentage(data?.swap_used, data?.swap_total),
      detail: finite(data?.swap_total) ? bytes(data.swap_total) : '',
    },
  ]
  return (
    <div className="gauges">
      {gauges.map(({ label, color, icon: Icon, value, detail }) => (
        <div className="gauge" key={label}>
          <div>
            <Icon size={13} />
            <span>{label}</span>
            <small title={detail}>{value === null ? '—' : `${value.toFixed(1)}%`}</small>
          </div>
          <Bar value={value} color={color} />
        </div>
      ))}
    </div>
  )
}
const LayersIcon = Workflow

export function LiveTraffic({ node }: { node: Node }) {
  const rx = node.metrics?.net_rx,
    tx = node.metrics?.net_tx
  const forecast = trafficForecast(node)
  const { used, limit } = forecast
  return (
    <>
      <div className="node-speed">
        <span>
          <ArrowDown size={13} /> <span>入站</span>
          <b>{bytes(rx, true)}</b>
        </span>
        <span>
          <ArrowUp size={13} /> <span>出站</span>
          <b>{bytes(tx, true)}</b>
        </span>
      </div>
      <div className="quota">
        <div>
          <span>
            {trafficModes[forecast.mode]}
            {node.simulatedTraffic && ' · 本机模拟校准'}
          </span>
          <b>
            {bytes(used)} / {limit ? bytes(limit) : '无配额'}
            {forecast.percent !== null && ' · ' + forecast.percent.toFixed(1) + '%'}
          </b>
        </div>
        <Bar
          value={forecast.percent === null ? null : Math.min(100, forecast.percent)}
          color={forecast.warning ? 'var(--' + forecast.warning + ')' : 'var(--cyan)'}
        />
        <div>
          <small>{forecast.days} 天后重置</small>
          <small className={'tone-' + forecast.warning}>预计周期用量 {bytes(forecast.projection)}</small>
        </div>
      </div>
    </>
  )
}

export const NodeCard = memo(function NodeCard({
  node,
  meta,
  data,
  location,
  canShowFinance,
  canShowExpiry,
  probes,
  onOpen,
  onLookingGlass,
  rules,
  nodes,
  mapping,
  compared,
  toggleCompare,
  compareDisabled,
}: BillingVisibility & {
  node: Node
  meta?: NodeMeta
  data: Finance
  location?: string
  probes?: Probe[]
  rules: ReturnType<typeof parseCardLatencyRules>
  nodes: Node[]
  mapping: Record<string, unknown>
  compared: boolean
  compareDisabled: boolean
  toggleCompare: (id: string) => void
  onOpen: (id: Node['id']) => void
  onLookingGlass: (id: Node['id']) => void
}) {
  const remark = remarkWithoutLookingGlass(str(node.public_remark))
  const rows = useMemo(
    () => cardLatencyRows(rules, probes ?? [], (probe) => categoryFor(probe, node, nodes, mapping)),
    [rules, probes, node, nodes, mapping],
  )
  return (
    <Glass className="node-card">
      <div className="node-card-header">
        <div className="node-flag" aria-label={str(node.country) || '地区未知'}>
          {flag(node.country)}
        </div>
        <div className="node-identity">
          <h3>
            <button className="node-link" onClick={() => onOpen(node.id)} title={node.name}>
              {node.name}
            </button>
          </h3>
          <div className="node-tags">
            <AsnBadge node={node} meta={meta} />
            {str(node.group) && <Chip>{str(node.group)}</Chip>}
            {location && <small className="geo-label" title={location}>{location}</small>}
          </div>
        </div>
        <input
          type="checkbox"
          className="compare-check"
          aria-label={'对比 ' + node.name}
          title="加入节点对比"
          disabled={compareDisabled && !compared}
          checked={compared}
          onChange={() => toggleCompare(String(node.id))}
        />
        <button className="icon-button card-arrow" aria-label={`查看 ${node.name} 详情`} onClick={() => onOpen(node.id)}>
          <ArrowUpRight size={17} />
        </button>
      </div>
      <div className="node-subtitle">
        <NodeStatus node={node} />
        {str(node.os) && <span title={str(node.os)}>{str(node.os)}</span>}
        <a
          className="card-lg"
          href={lookingGlassPath(node.id)}
          title="Looking Glass 诊断"
          aria-label={`${node.name} Looking Glass 诊断`}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            onLookingGlass(node.id)
          }}
        >LG <ArrowUpRight size={11} /></a>
      </div>
      {remark && <p className="node-remark">{remark}</p>}
      <LiveGauges node={node} />
      <LiveTraffic node={node} />
      <div className="card-latency" role="group" aria-label="近期探测时延与丢包率">
        {rows.map(({ label, probe }, index) => (
          <LatencyStrips key={index} label={label} probe={probe} />
        ))}
      </div>
      <NodeFinance data={data} canShowFinance={canShowFinance} canShowExpiry={canShowExpiry} />
    </Glass>
  )
})

export function NodeTable({
  nodes,
  meta,
  locations,
  finance,
  canShowFinance,
  canShowExpiry,
  probes,
  onOpen,
}: BillingVisibility & {
  nodes: Node[]
  meta: MetaMap
  locations: ReadonlyMap<string, string>
  finance: Map<string, Finance>
  probes: ReadonlyMap<string, Probe[]>
  onOpen: (node: Node) => void
}) {
  const percentText = (value: number | null) => (value === null ? '—' : `${value.toFixed(1)}%`)
  return (
    <Glass className="table-overflow">
      <table className="data-table fleet-table">
        <thead>
          <tr>
            {[
              '节点 / ASN',
              '状态',
              'CPU',
              '内存',
              '实时网速',
              '本月流量',
              '平均时延',
              ...(canShowExpiry ? ['续费 / 到期'] : []),
              ...(canShowFinance ? ['价格 / 周期', '剩余价值'] : []),
            ].map((label) => (
              <th key={label}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {nodes.map((node) => {
            const id = String(node.id)
            const cost = finance.get(id)!
            const used = trafficForecast(node).used
            const location = locations.get(id)
            return (
              <tr key={id}>
                <th scope="row">
                  <button className="node-link table-node" onClick={() => onOpen(node)}>
                    <span>{flag(node.country)}</span> {node.name}
                    <ArrowUpRight size={13} />
                  </button>
                  <div className="node-tags">
                    <AsnBadge node={node} meta={meta[id]} />
                    {str(node.group) && <Chip>{node.group}</Chip>}
                    {location && <small className="geo-label" title={location}>{location}</small>}
                  </div>
                </th>
                <td>
                  <NodeStatus node={node} />
                </td>
                <td>{percentText(loadPercent(node))}</td>
                <td>{percentText(memoryPercent(node))}</td>
                <td>
                  <span className="table-dual">
                    <ArrowDown size={13} /> {bytes(node.metrics?.net_rx, true)}
                  </span>
                  <span className="table-dual">
                    <ArrowUp size={13} /> {bytes(node.metrics?.net_tx, true)}
                  </span>
                </td>
                <td>
                  {bytes(used)}
                  {amount(node.traffic_limit) > 0 && (
                    <small className="table-secondary">/ {bytes(node.traffic_limit)}</small>
                  )}
                </td>
                <td>{latencyText(meanLatency(probes.get(id)) ?? undefined)}</td>
                {canShowExpiry && <td>
                  <span>{cost.expire || '—'}</span>
                  <small className="table-secondary">
                    {expiryLabel(cost.days)}
                    {cost.renew && ` · 续费 ${cost.renew}`}
                  </small>
                </td>}
                {canShowFinance && <>
                  <td>{cost.price > 0 ? currency(cost.price, cost.code) : '—'} <small className="table-secondary">{cost.label}</small></td>
                  <td>{cost.price > 0 && cost.fraction !== null ? currency(cost.remaining, cost.code) : '—'}</td>
                </>}
              </tr>
            )
          })}
        </tbody>
      </table>
    </Glass>
  )
}
export function EmptyNodes({ loaded, filtered }: { loaded: boolean; filtered: boolean }) {
  return (
    <Glass className="empty-state">
      {loaded ? <Server size={24} /> : <Network size={24} />}
      <strong>{loaded ? (filtered ? '没有匹配的节点' : '当前没有可见节点') : '正在连接监控服务'}</strong>
      {loaded && filtered && <small>可调整关键词或切换分组。</small>}
    </Glass>
  )
}
