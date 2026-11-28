import { memo, useMemo, useState } from 'react'
import { ArrowUpRight, Radio } from 'lucide-react'
import { backhaulRating, carriers, carrierName, categoryFor, ipFamily, routeTag } from '../lib/backhaul'
import { jsonObject } from '../lib/config'
import { latencyColor, latencyText, lossText, type Probe } from '../lib/mesh'
import { flag } from '../lib/protocol'
import type { MetaMap, Node } from '../lib/types'
import { HistoryPanel } from './HistoryPanel'
import { AsnBadge } from './NodeList'
import { Chip, Glass, SectionHeading } from './UI'

const gradeTone: Record<string, string> = {
  极佳: 'green',
  优良: 'cyan',
  一般: 'amber',
  波动: 'rose',
  离线: 'rose',
}

function CarrierReadings({ probes, tag }: { probes: Probe[]; tag: string }) {
  return (
    <div className="carrier-readings">
      {tag && <Chip tone="violet">{tag}</Chip>}
      {probes.map((probe) => (
        <div className="probe-reading" key={probe.id} title={probe.name}>
          <small>{ipFamily(probe.name) ? `IPv${ipFamily(probe.name)}` : probe.name}</small>
          <Chip tone={latencyColor(probe.latest, probe.loss)}>{latencyText(probe.latest)}</Chip>
          <small>丢包 {lossText(probe.loss)}</small>
        </div>
      ))}
      {!probes.length && <span className="muted">—</span>}
    </div>
  )
}

export function BackhaulTable({
  nodes,
  peers,
  meta,
  probes,
  mappingText,
  onNode,
}: {
  nodes: Node[]
  peers: Node[]
  meta: MetaMap
  probes: ReadonlyMap<string, Probe[]>
  mappingText: string
  onNode?: (node: Node) => void
}) {
  const mapping = useMemo(() => jsonObject(mappingText), [mappingText])
  if (!nodes.length)
    return (
      <Glass className="empty-state">
        <Radio size={22} />
        <strong>当前分组暂无节点</strong>
      </Glass>
    )
  return (
    <Glass className="table-overflow">
      <table className="data-table backhaul-table">
        <thead>
          <tr>
            <th>节点</th>
            {carriers.map((carrier) => (
              <th key={carrier}>{carrierName[carrier]}回程</th>
            ))}
            <th>国际探针</th>
            <th>综合评级</th>
          </tr>
        </thead>
        <tbody>
          {nodes.map((node) => {
            const id = String(node.id)
            const measurements = node.online ? (probes.get(id) ?? []) : []
            const categorized = measurements.map(
              (probe) => [categoryFor(probe, node, peers, mapping), probe] as const,
            )
            const international = categorized
              .filter(([category]) => category === 'international')
              .map(([, probe]) => probe)
            const domestic = categorized
              .filter(([category]) => category !== 'international' && category !== 'mesh')
              .map(([, probe]) => probe)
            const grade = backhaulRating(node.online, domestic.length ? domestic : international)
            return (
              <tr key={id}>
                <th scope="row">
                  {onNode ? (
                    <button className="node-link table-node" onClick={() => onNode(node)}>
                      <span>{flag(node.country)}</span>
                      {node.name}
                      <ArrowUpRight size={12} />
                    </button>
                  ) : (
                    <span className="table-node">
                      {flag(node.country)} {node.name}
                    </span>
                  )}
                  <div className="node-tags">
                    <AsnBadge node={node} meta={meta[id]} />
                  </div>
                </th>
                {carriers.map((carrier) => (
                  <td key={carrier}>
                    <CarrierReadings
                      tag={routeTag(node, meta[id], carrier)}
                      probes={categorized.filter(([category]) => category === carrier).map(([, probe]) => probe)}
                    />
                  </td>
                ))}
                <td>
                  {international.length ? (
                    <details className="probe-details">
                      <summary>{international.length} 条实测</summary>
                      <div>
                        {international.map((probe) => (
                          <div className="probe-international" key={probe.id}>
                            <span>{probe.name}</span>
                            <Chip tone={latencyColor(probe.latest, probe.loss)}>{latencyText(probe.latest)}</Chip>
                            <small>{lossText(probe.loss)}</small>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  <Chip tone={gradeTone[grade]}>{grade}</Chip>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </Glass>
  )
}

export const BackhaulSection = memo(function BackhaulSection({
  nodes,
  peers,
  meta,
  probes,
  mappingText,
  days,
  tone,
  refresh,
  onNode,
}: {
  nodes: Node[]
  peers: Node[]
  meta: MetaMap
  probes: ReadonlyMap<string, Probe[]>
  mappingText: string
  days: unknown
  tone: 'dark' | 'light'
  refresh: number
  onNode: (node: Node) => void
}) {
  const [selected, setSelected] = useState('')
  const node = nodes.find((node) => String(node.id) === selected) ?? nodes.find((node) => node.online) ?? nodes[0]
  return (
    <section className="dashboard-section" aria-labelledby="backhaul">
      <SectionHeading
        id="backhaul"
        count={nodes.length}
        title="三网回程"
        aside={
          <span className="section-meta">
            <Radio size={15} /> 运营商与国际探针
          </span>
        }
      />
      <BackhaulTable
        nodes={nodes}
        peers={peers}
        meta={meta}
        probes={probes}
        mappingText={mappingText}
        onNode={onNode}
      />
      {node && (
        <>
          <div className="section-tabs scroll-x" aria-label="回程历史节点">
            {nodes.map((item) => (
              <button
                key={item.id}
                aria-pressed={item.id === node.id}
                onClick={() => setSelected(String(item.id))}
              >
                {flag(item.country)} {item.name}
              </button>
            ))}
          </div>
          <HistoryPanel
            node={node}
            nodes={peers}
            days={days}
            tone={tone}
            mappingText={mappingText}
            refresh={refresh}
          />
        </>
      )}
    </section>
  )
})
