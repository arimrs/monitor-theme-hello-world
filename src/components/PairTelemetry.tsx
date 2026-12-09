import { X } from 'lucide-react'
import { asnFor, jitterText, latencyText, lossText, type MeshLink } from '../lib/mesh'
import { backhaulRating } from '../lib/backhaul'
import { formatGeoLocation } from '../lib/geo'
import { flag } from '../lib/protocol'
import { routeCitiesSummary, routeStatusLabel, type RouteTrace } from '../lib/routing'
import type { Node, MetaMap, Id } from '../lib/types'
import { Sparkline } from './Sparkline'
export function PairTelemetry({
  a,
  b,
  meta,
  city,
  forward,
  reverse,
  trace,
  is2D,
  onAnchor,
  onNode,
  clear,
}: {
  a: Node
  b: Node
  meta: MetaMap
  city: (id: Id) => string | undefined
  forward?: MeshLink
  reverse?: MeshLink
  trace?: RouteTrace
  is2D?: boolean
  onAnchor: () => void
  onNode: (id: Id) => void
  clear: () => void
}) {
  const left = asnFor(a, meta[String(a.id)]),
    right = asnFor(b, meta[String(b.id)])
  const f = forward?.probe,
    r = reverse?.probe
  const directions = [['A → B', f], ['B → A', r]] as const
  return (
    <aside className="hud peering-card pair-telemetry" aria-label="点对点遥测">
      <header>
        <strong className="pair-title">
          <span title={a.name}>{a.name} <small>[{left.asn || '—'}]</small></span>
          <span>⇄</span>
          <span title={b.name}>{b.name} <small>[{right.asn || '—'}]</small></span>
        </strong>
        <button className="icon-button" aria-label="解除固定 (Esc)" title="解除固定 (Esc)" onClick={clear}>
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      <div className="pair-grid">
        <div className="pair-overview">
          <div className="pair-locations">
            {([[a, left.org], [b, right.org]] as const).map(([endpoint, org]) => {
              const label = [formatGeoLocation(city(endpoint.id), endpoint.country), org].filter(Boolean).join(' · ')
              return label && (
                <span key={endpoint.id}>
                  {flag(endpoint.country)}
                  <small className="geo-label" title={label}>{label}</small>
                </span>
              )
            })}
          </div>
          {(left.inferred || right.inferred) && <small>≈ 厂商推断 ASN（管理员登录后自动识别）</small>}
          {trace && (
            <div className="pair-route-box">
              <span>
                {routeStatusLabel(trace.status)}
                {trace.detourMs > 0 ? ` · 绕路 +${trace.detourMs} ms` : ''}
                {is2D && trace.hops.length > 2 ? ' · 2D 绕路轨迹' : ''}
              </span>
              <small>{routeCitiesSummary(trace)}</small>
            </div>
          )}
        </div>
        {directions.map(([label, probe]) => (
          <div className="pair-direction" key={label}>
            <div>
              <span>{label}</span>
              <b>{probe ? latencyText(probe.latest) : '待测'}</b>
            </div>
            <Sparkline values={probe?.points.map((p) => p.latency) ?? []} label={label + ' 时延'} />
            <small>
              时延范围 {jitterText(probe?.band)} · 丢包 {probe ? lossText(probe.loss) : '—'}
            </small>
          </div>
        ))}
      </div>
      <footer>
        <div className="pair-grade">
          Δ {f?.latest != null && r?.latest != null ? latencyText(Math.abs(f.latest - r.latest)) : '—'} ·{' '}
          {f && r ? backhaulRating(a.online && b.online, [f, r]) : '待测'}
        </div>
        <div className="pair-actions">
          <button onClick={onAnchor}>以 B 为新起点</button>
          <button onClick={() => onNode(a.id)}>A 路由详情</button>
          <button onClick={() => onNode(b.id)}>B 详情</button>
        </div>
      </footer>
    </aside>
  )
}
