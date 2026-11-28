import { ArrowLeft, ArrowUpRight, CircuitBoard, GitFork, Radio, Route } from 'lucide-react'
import { asnFor, type MeshLink, type Probe } from '../lib/mesh'
import { lookingGlassPath, remarkWithoutLookingGlass } from '../lib/lookingGlass'
import { duration, finite, flag, str } from '../lib/protocol'
import type { Finance } from '../lib/finance'
import type { RouteTrace } from '../lib/routing'
import type { BillingVisibility, Config, MetaMap, Node } from '../lib/types'
import { BackhaulTable } from './BackhaulSection'
import { NodeFinance } from './FinanceSummaryBar'
import { HistoryPanel } from './HistoryPanel'
import { FlowCards } from './FlowCards'
import { AsnBadge, LiveGauges, LiveTraffic, NodeStatus } from './NodeList'
import { RouteTracePanel } from './RouteTracePanel'
import { Chip, Glass } from './UI'

export type DetailProps = BillingVisibility & {
  node: Node
  nodes: Node[]
  meta: MetaMap
  finance: Finance
  location?: string
  probes: ReadonlyMap<string, Probe[]>
  links: MeshLink[]
  routes: ReadonlyMap<string, RouteTrace>
  config: Config
  tone: 'light' | 'dark'
  historyDays: unknown
  onCalibrate: () => void
  onLookingGlass: (id: Node['id']) => void
  onSaveHops?: (nextJson: string) => Promise<void> | void
  refresh: number
}

export function NodeDetail({
  node,
  nodes,
  meta,
  finance,
  location,
  canShowFinance,
  canShowExpiry,
  probes,
  links,
  routes,
  config,
  tone,
  historyDays,
  refresh,
  quick,
  onCalibrate,
  onLookingGlass,
  onSaveHops,
  onPage,
  onBack,
}: DetailProps & {
  quick?: boolean
  onPage?: () => void
  onBack?: () => void
}) {
  const id = String(node.id)
  const nodeMeta = meta[id]
  const peer = asnFor(node, nodeMeta)
  const remark = remarkWithoutLookingGlass(str(node.public_remark))
  const personalLinks = links.filter((link) => String(link.source.id) === id || String(link.target.id) === id)
  const specs = [
    ['处理器', str(node.cpu_name)],
    ['核心', finite(node.cpu_cores) && node.cpu_cores > 0 ? String(node.cpu_cores) : ''],
    ['架构', str(node.arch)],
    ['虚拟化', str(node.virt)],
    ['操作系统', str(node.os)],
    ['内核', str(node.kernel)],
    ['Agent 版本', str(node.agent_version)],
    ['运行时间', duration(node.metrics?.uptime)],
  ]

  return (
    <div className={`node-detail ${quick ? 'detail-quick' : ''}`}>
      {!quick && (
        <button className="control detail-back" onClick={onBack}>
          <ArrowLeft size={16} /> 返回总览
        </button>
      )}
      <Glass className="detail-identity">
        <div className="node-flag">{flag(node.country)}</div>
        <div className="detail-name">
          {quick ? <h3>{node.name}</h3> : <h1>{node.name}</h1>}
          <div className="node-tags">
            <NodeStatus node={node} />
            <AsnBadge node={node} meta={nodeMeta} />
            {str(node.group) && <Chip>{str(node.group)}</Chip>}
            {location && <small className="geo-label" title={location}>{location}</small>}
          </div>
        </div>
        <div className="detail-actions">
          <a className="control" href={lookingGlassPath(node.id)} onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            onLookingGlass(node.id)
          }}>
            <Route size={15} /> LG 诊断
          </a>
          {quick && (
            <button className="control" onClick={onPage}>
              完整详情 <ArrowUpRight size={15} />
            </button>
          )}
        </div>
        {(remark || peer.org) && <p>{[remark, peer.org].filter(Boolean).join(' · ')}</p>}
      </Glass>
      <div className="detail-facts">
        <Glass className="detail-panel">
          <h3>
            <CircuitBoard size={17} /> 硬件与软件
          </h3>
          <dl className="specs">
            {specs.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value || '—'}</dd>
              </div>
            ))}
          </dl>
        </Glass>
        <Glass className="detail-panel">
          <h3>
            <Radio size={17} /> 实时指标
          </h3>
          <LiveGauges node={node} />
          <LiveTraffic node={node} />
          <button className="control" onClick={onCalibrate}>
            流量校准
          </button>
        </Glass>
        {(canShowFinance || canShowExpiry) && (
          <Glass className="detail-panel detail-billing">
            <h3>{canShowFinance && canShowExpiry ? '续费与剩余价值' : canShowFinance ? '价格与剩余价值' : '续费与到期'}</h3>
            <NodeFinance data={finance} full canShowFinance={canShowFinance} canShowExpiry={canShowExpiry} />
          </Glass>
        )}
      </div>
      <HistoryPanel node={node} nodes={nodes} days={historyDays} tone={tone} kind="metrics" refresh={refresh} />
      <h3 className="detail-section-title">
        <Radio size={18} /> 三网回程
      </h3>
      <BackhaulTable
        nodes={[node]}
        peers={nodes}
        meta={meta}
        probes={probes}
        mappingText={config.meshProbeMappingJson}
      />
      <HistoryPanel
        node={node}
        nodes={nodes}
        days={historyDays}
        tone={tone}
        mappingText={config.meshProbeMappingJson}
        refresh={refresh}
      />
      <h3 className="detail-section-title">
        <Route size={18} /> 路由绕路与城市跳点
      </h3>
      <RouteTracePanel
        node={node}
        links={links}
        routes={routes}
        meta={meta}
        routeHopsJson={config.routeHopsJson}
        onSaveHops={onSaveHops}
      />
      <h3 className="detail-section-title">
        <GitFork size={18} /> AS 对接与 VPS 互联
      </h3>
      <FlowCards links={personalLinks} meta={meta} showAsn={config.showAsnLabels} />
    </div>
  )
}
