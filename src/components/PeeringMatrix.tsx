import { useState } from 'react'
import { asnFor, latencyColor, latencyText, lossText, type MeshLink } from '../lib/mesh'
import { flag } from '../lib/protocol'
import type { MetaMap, Node } from '../lib/types'

type Props = {
  nodes: Node[]
  codes: Map<string, string>
  meta: MetaMap
  pairs: Map<string, MeshLink>
  showAsn: boolean
  onSelect: (link: MeshLink) => void
}

export function PeeringMatrix({ nodes, codes, meta, pairs, showAsn, onSelect }: Props) {
  const [withAsn, setWithAsn] = useState(true)
  const detailed = withAsn && showAsn
  const labels = nodes.map((node) => {
    const { asn, inferred } = asnFor(node, meta[String(node.id)])
    return { node, label: asn ? (inferred ? '≈' : '') + asn : 'ASN 未知' }
  })
  const heading = ({ node, label }: (typeof labels)[number], short = false) => (
    <>
      <span title={node.name}>
        {flag(node.country)} {short ? (codes.get(String(node.id)) ?? node.name) : node.name}
      </span>
      {detailed && <small>{label}</small>}
    </>
  )
  return (
    <div className="matrix-panel">
      <header>
        <strong>节点互测</strong>
        {showAsn && (
          <button className="control" aria-pressed={withAsn} onClick={() => setWithAsn(!withAsn)}>
            {withAsn ? '延迟 + ASN' : '延迟'}
          </button>
        )}
      </header>
      <div className="matrix-scroll" tabIndex={0} aria-label="滚动查看全部节点">
        <table className="data-table mesh-table" aria-label="VPS 时延与 ASN 接入矩阵">
          <thead>
            <tr>
              <th scope="col">源 ↓ / 目标 →</th>
              {labels.map((item) => (
                <th scope="col" key={item.node.id}>
                  {heading(item, true)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((source) => (
              <tr key={source.node.id}>
                <th scope="row">{heading(source)}</th>
                {labels.map((target) => {
                  const key = JSON.stringify([String(source.node.id), String(target.node.id)])
                  const link = pairs.get(key)
                  const pair = source.label + ' → ' + target.label
                  if (source.node.id === target.node.id)
                    return (
                      <td className="mesh-blank" key={key}>
                        —
                      </td>
                    )
                  return (
                    <td className="mesh-blank" key={key}>
                      {link ? (
                        <button
                          className={`heat-cell tone-${latencyColor(link.probe.latest, link.probe.loss)}`}
                          aria-label={`${source.node.name} → ${target.node.name} · ${latencyText(link.probe.latest)}`}
                          title={`${showAsn ? pair + ' · ' : ''}丢包 ${lossText(link.probe.loss)}`}
                          onClick={() => onSelect(link)}
                        >
                          <b>{latencyText(link.probe.latest)}</b>
                        </button>
                      ) : (
                        <>待测</>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
