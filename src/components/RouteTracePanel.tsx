import { useMemo, useState } from 'react'
import { ArrowRight, Compass, Edit3, Route, Save, Trash2 } from 'lucide-react'
import { validCoords } from '../lib/geo'
import { latencyColor, latencyText, type MeshLink } from '../lib/mesh'
import { flag } from '../lib/protocol'
import {
  parseRouteHops,
  routeStatusLabel,
  serializeHopKey,
  type CustomHopInput,
  type RouteTrace,
} from '../lib/routing'
import type { MetaMap, Node } from '../lib/types'
import { Chip, Glass } from './UI'

type Props = {
  node: Node
  links: MeshLink[]
  routes: ReadonlyMap<string, RouteTrace>
  meta: MetaMap
  routeHopsJson: string
  onSaveHops?: (nextJson: string) => Promise<void> | void
}

function formatHopsForEditor(hops: RouteTrace['hops']) {
  return hops
    .map((h) => [h.city, h.country ?? '', h.lat, h.lng, h.rtt, h.ixp ?? '', h.asn ?? ''].join(', '))
    .join('\n')
}

function parseEditorLines(text: string): CustomHopInput[] {
  const result: CustomHopInput[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(/[,\t|]/).map((s) => s.trim())
    const city = parts[0]
    const country = parts[1] || undefined
    const lat = parts[2] ? Number(parts[2]) : NaN
    const lng = parts[3] ? Number(parts[3]) : NaN
    const rtt = parts[4] !== undefined && parts[4] !== '' ? Number(parts[4]) : undefined
    const ixp = parts[5] || undefined
    const asn = parts[6] || undefined
    if (!city || !validCoords(lat, lng)) continue
    result.push({
      city,
      country,
      lat,
      lng,
      rtt: rtt !== undefined && Number.isFinite(rtt) && rtt >= 0 ? rtt : undefined,
      ixp,
      asn,
    })
  }
  return result
}

export function RouteTracePanel({ node, links, routes, routeHopsJson, onSaveHops }: Props) {
  const nodeId = String(node.id)
  const outgoing = useMemo(
    () =>
      links
        .filter((link) => String(link.source.id) === nodeId)
        .map((link) => ({ link, trace: routes.get(link.key) }))
        .filter((item): item is { link: MeshLink; trace: RouteTrace } => Boolean(item.trace))
        .sort((a, b) => (b.trace.detourMs - a.trace.detourMs) || (b.trace.measuredRtt ?? 0) - (a.trace.measuredRtt ?? 0)),
    [links, nodeId, routes],
  )

  const [selectedKey, setSelectedKey] = useState<string>()
  const [editingKey, setEditingKey] = useState<string>()
  const [editorText, setEditorText] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  const active = outgoing.find((item) => item.link.key === selectedKey) ?? outgoing[0]
  if (!outgoing.length || !active) {
    return (
      <Glass className="route-trace-panel">
        <div className="route-trace-empty">
          <Route size={18} />
          <span>暂无可用的机间路由追踪数据，完成 VPS 互测后将自动解析精确到城市的去程与绕路路径。</span>
        </div>
      </Glass>
    )
  }

  const { trace, link } = active
  const editing = editingKey === link.key
  const tone =
    trace.status === 'direct' ? 'green' : trace.status === 'cable' ? 'cyan' : trace.status === 'detour' ? 'amber' : 'red'
  const hopKey = serializeHopKey(trace.from.id, trace.to.id)
  const legacyHopKey = `${trace.from.id}-${trace.to.id}`

  const openEditor = () => {
    // Live measurements can reorder peers or temporarily remove the edited route.
    setSelectedKey(link.key)
    setEditingKey(link.key)
    setEditorText(formatHopsForEditor(trace.hops))
    setNotice('')
  }

  const saveCustom = async () => {
    if (!onSaveHops) return
    const parsed = parseEditorLines(editorText)
    if (parsed.length < 2) {
      setNotice('请至少输入 2 行有效跳点（格式：城市, 国家码, 纬度, 经度, 延迟ms, IXP/枢纽, ASN）')
      return
    }
    setSaving(true)
    setNotice('')
    try {
      const current = parseRouteHops(routeHopsJson)
      delete current[legacyHopKey]
      current[hopKey] = parsed
      await onSaveHops(JSON.stringify(current, null, 2))
      setEditingKey(undefined)
      setNotice('已保存实测城市跳点')
    } catch (err) {
      setNotice((err as Error).message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const clearCustom = async () => {
    if (!onSaveHops) return
    setSaving(true)
    try {
      const current = parseRouteHops(routeHopsJson)
      delete current[hopKey]
      delete current[legacyHopKey]
      await onSaveHops(JSON.stringify(current, null, 2))
      setEditingKey(undefined)
      setNotice('已恢复自动时延推演')
    } catch (err) {
      setNotice((err as Error).message || '清除失败')
    } finally {
      setSaving(false)
    }
  }

  const maxRtt = Math.max(1, trace.measuredRtt ?? trace.directFiberRtt)

  return (
    <Glass className="route-trace-panel">
      <div className="route-peer-strip scroll-x" role="tablist" aria-label="选择目标节点查看绕路详情">
        {outgoing.map(({ link: item, trace: t }) => {
          const isCurrent = item.key === active.link.key
          const color = latencyColor(item.probe.latest, item.probe.loss)
          return (
            <button
              key={item.key}
              role="tab"
              disabled={saving}
              aria-selected={isCurrent}
              className={`route-peer-pill ${isCurrent ? 'active' : ''}`}
              onClick={() => {
                setSelectedKey(item.key)
                setEditingKey(undefined)
                setNotice('')
              }}
            >
              <span>
                {flag(item.target.country)} {item.target.name}
              </span>
              <b className={`tone-${color}`}>{latencyText(item.probe.latest)}</b>
              <em className={`route-tag route-tag-${t.status}`}>{routeStatusLabel(t.status)}</em>
            </button>
          )
        })}
      </div>

      <div className="route-summary-bar">
        <div className="route-title-row">
          <div className="route-endpoints">
            <Compass size={16} />
            <strong>
              {flag(trace.from.country)} {trace.from.name}
            </strong>
            <ArrowRight size={14} />
            <strong>
              {flag(trace.to.country)} {trace.to.name}
            </strong>
            <Chip tone={tone}>{routeStatusLabel(trace.status)}</Chip>
            <Chip tone={trace.source === 'measured' ? 'green' : 'muted'}>
              {trace.source === 'measured' ? '实测跳点' : '时延与走廊推演'}
            </Chip>
          </div>
          {onSaveHops && (
            <button className="control route-edit-btn" disabled={saving} onClick={() => (editing ? setEditingKey(undefined) : openEditor())}>
              <Edit3 size={13} /> {editing ? '取消编辑' : '录入实测跳点'}
            </button>
          )}
        </div>

        <div className="route-kpis">
          <div>
            <small>实测去程 RTT</small>
            <b>{latencyText(trace.measuredRtt)}</b>
          </div>
          <div>
            <small>实测回程 RTT</small>
            <b>{latencyText(trace.reverseRtt)}</b>
          </div>
          <div>
            <small>理论直连光缆</small>
            <b>{latencyText(trace.directFiberRtt)}</b>
          </div>
          <div>
            <small>绕路增量 / 系数</small>
            <b className={trace.status === 'detour' ? 'tone-amber' : 'tone-green'}>
              +{trace.detourMs} ms · {trace.detourRatio.toFixed(2)}×
            </b>
          </div>
          <div>
            <small>路径 / 直线里程</small>
            <b>
              {trace.routeKm.toLocaleString()} / {trace.directKm.toLocaleString()} km
            </b>
          </div>
          <div>
            <small>传输走廊</small>
            <b>{trace.corridorName}</b>
          </div>
        </div>
      </div>

      {editing ? (
        <div className="route-editor">
          <p>每行一跳：`城市, 国家码, 纬度, 经度, 累计延迟ms, IXP/机房(可选), ASN(可选)`</p>
          <textarea rows={6} disabled={saving} value={editorText} onChange={(e) => setEditorText(e.target.value)} />
          <div className="route-editor-actions">
            <button className="primary" disabled={saving} onClick={() => void saveCustom()}>
              <Save size={14} /> 保存跳点
            </button>
            {trace.source === 'measured' && (
              <button className="control" disabled={saving} onClick={() => void clearCustom()}>
                <Trash2 size={14} /> 恢复自动推演
              </button>
            )}
          </div>
        </div>
      ) : (
        <ol className="hop-timeline" aria-label="城市逐跳路由过程">
          {trace.hops.map((hop, index) => {
            const pct = Math.max(4, Math.min(100, (hop.rtt / maxRtt) * 100))
            return (
              <li key={`${hop.city}-${index}`} className={`hop-item ${hop.isEndpoint ? 'hop-endpoint' : 'hop-transit'}`}>
                <div className="hop-index">#{index + 1}</div>
                <div className="hop-main">
                  <div className="hop-city">
                    <strong>
                      {hop.country ? `${flag(hop.country)} ` : ''}
                      {hop.city}
                    </strong>
                    {hop.ixp && <span className="hop-ixp">{hop.ixp}</span>}
                    {hop.asn && <code className="hop-asn">{hop.asn}</code>}
                    {!hop.isEndpoint && <span className="hop-via">绕行中转</span>}
                  </div>
                  <div className="hop-bar-track">
                    <div className="hop-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                </div>
                <div className="hop-metrics">
                  <b>{hop.rtt} ms</b>
                  <small>{index === 0 ? '起点' : `+${hop.segmentMs} ms`}</small>
                </div>
              </li>
            )
          })}
        </ol>
      )}
      {notice && <p className="route-notice">{notice}</p>}
      <p className="route-footnote">
        提示：3D 地球保持干净的直连大圆弧线；切换至首页「2D 地图」即可在地图上直接可视化上述城市级绕路轨迹。
        {link.sourceAsn && link.targetAsn ? ` 当前对接：${link.sourceAsn} ⇄ ${link.targetAsn}。` : ''}
      </p>
    </Glass>
  )
}
