import { useState } from 'react'
import { ArrowRight, ArrowRightLeft, GitFork } from 'lucide-react'
import { jitterText, latencyColor, latencyText, lossText, type MeshLink } from '../lib/mesh'
import type { MetaMap } from '../lib/types'
import { AsnBadge } from './NodeList'
import { Chip, Glass } from './UI'

export function FlowCards({
  links,
  meta,
  showAsn = true,
}: {
  links: MeshLink[]
  meta: MetaMap
  showAsn?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  if (!links.length)
    return (
      <Glass className="empty-state flow-empty">
        <GitFork size={20} />
        <strong>暂无已匹配的链路</strong>
      </Glass>
    )
  return (
    <>
      <div className="flow-grid">
        {(expanded ? links : links.slice(0, 6)).map((link) => {
          const target = link.target.name
          const tone = latencyColor(link.probe.latest, link.probe.loss)
          return (
            <Glass className={`flow-card tone-${tone}`} key={link.key}>
              <div className="flow-kind">
                <Chip>VPS 实测互连</Chip>
                <span>任务 #{link.probe.id}</span>
              </div>
              <div className="flow-endpoints">
                <div>
                  <strong title={link.source.name}>{link.source.name}</strong>
                  {showAsn && <AsnBadge node={link.source} meta={meta[String(link.source.id)]} />}
                </div>
                <div className="flow-latency">
                  <span>{latencyText(link.probe.latest)}</span>
                  {link.reverse ? <ArrowRightLeft size={16} /> : <ArrowRight size={16} />}
                </div>
                <div>
                  <strong title={target}>{target}</strong>
                  {showAsn && <AsnBadge node={link.target} meta={meta[String(link.target.id)]} />}
                </div>
              </div>
              <div
                className={`packet-bar ${link.probe.latest === null ? 'packet-timeout' : ''}`}
                aria-hidden="true"
              >
                <i />
              </div>
              <div className="flow-foot">
                <span>
                  中位 {latencyText(link.probe.median)} · 丢包 {lossText(link.probe.loss)}
                </span>
                <span>
                  {link.reverse
                    ? `反向 ${latencyText(link.reverse.latest)}`
                    : `波段 ${jitterText(link.probe.band)}`}
                </span>
              </div>
            </Glass>
          )
        })}
      </div>
      {links.length > 6 && (
        <button className="control show-more" onClick={() => setExpanded((value) => !value)}>
          {expanded ? '收起链路' : `显示全部 ${links.length} 条链路`}
        </button>
      )}
    </>
  )
}
