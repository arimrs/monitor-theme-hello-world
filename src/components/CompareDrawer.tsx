import { trafficForecast, trafficModes } from '../lib/traffic'
import { currency, expiryLabel } from '../lib/finance'
import { carrierName, carriers } from '../lib/backhaul'
import { asnFor, latencyText } from '../lib/mesh'
import { bytes } from '../lib/protocol'
import type { Node } from '../lib/types'
import { backhaulFor, type FleetData } from './FleetTools'
import { Drawer } from './UI'

export function CompareDrawer({
  data,
  ids,
  toggle,
  close,
}: {
  data: FleetData
  ids: string[]
  toggle: (id: string) => void
  close: () => void
}) {
  const selected = data.nodes.filter((n) => ids.includes(String(n.id)))
  const percent = (v: number | null) => (v === null ? '—' : v.toFixed(1) + '%')
  const columns = selected.map((n) => {
    const traffic = trafficForecast(n),
      finance = data.ledger.get(String(n.id))!,
      backhaul = backhaulFor(n, data)
    return [
      n.cpu_name || '—',
      [n.cpu_cores && n.cpu_cores + ' 核', n.arch, n.virt, n.os].filter(Boolean).join(' · '),
      percent(n.metrics?.cpu ?? null),
      bytes(n.metrics?.mem_used) + ' / ' + bytes(n.metrics?.mem_total),
      bytes(n.metrics?.disk_used) + ' / ' + bytes(n.metrics?.disk_total),
      bytes(n.metrics?.net_rx, true) + ' ↓ / ' + bytes(n.metrics?.net_tx, true) + ' ↑',
      bytes(traffic.used) +
        ' / ' +
        (traffic.limit ? bytes(traffic.limit) : '无配额') +
        ' · ' +
        trafficModes[traffic.mode],
      bytes(traffic.projection) + ' · ' + traffic.days + ' 天后重置',
      ...(data.canShowFinance ? [finance.fraction !== null ? currency(finance.remaining, finance.code) : '—'] : []),
      ...(data.canShowExpiry ? [expiryLabel(finance.days)] : []),
      ...carriers.map(
        (carrier) =>
          backhaul
            .filter((p) => p.category === carrier)
            .map((p) => latencyText(p.latest))
            .join(' / ') || '—',
      ),
    ]
  })
  return (
    <Drawer title="节点对比" close={close} className="compare-drawer">
      <div className="drawer-content">
        <div className="compare-picker">
          {data.nodes.map((n) => (
            <label key={n.id}>
              <input
                type="checkbox"
                checked={ids.includes(String(n.id))}
                disabled={!ids.includes(String(n.id)) && selected.length >= 4}
                onChange={() => toggle(String(n.id))}
              />
              {n.name}
            </label>
          ))}
        </div>
        {selected.length < 2 ? (
          <p className="muted">选择 2–4 台节点进行对比。</p>
        ) : (
          <>
            <div className="table-overflow">
              <table className="data-table compare-table">
                <thead>
                  <tr>
                    <th>指标</th>
                    {selected.map((n) => (
                      <th key={n.id}>{n.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    '处理器',
                    '规格',
                    'CPU',
                    '内存',
                    '磁盘',
                    '实时网速',
                    '月流量 / 配额',
                    '预计周期用量',
                    ...(data.canShowFinance ? ['剩余价值'] : []),
                    ...(data.canShowExpiry ? ['到期'] : []),
                    ...carriers.map((c) => carrierName[c] + '回程'),
                  ].map((key, i) => (
                    <tr key={key}>
                      <th>{key}</th>
                      {columns.map((c, j) => (
                        <td key={selected[j].id}>{c[i]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h3>节点间直连</h3>
            {selected.flatMap((a, i) =>
              selected.slice(i + 1).map((b) => {
                const lookup = (a: Node, b: Node) =>
                  data.links.find((l) => l.source.id === a.id && l.target.id === b.id)
                return (
                  <div className="compare-peer" key={JSON.stringify([a.id, b.id])}>
                    <b>
                      {a.name} ⇄ {b.name}
                    </b>
                    <small>
                      {asnFor(a, data.meta[String(a.id)]).asn || '—'} ⇄{' '}
                      {asnFor(b, data.meta[String(b.id)]).asn || '—'}
                    </small>
                    <span>
                      → {latencyText(lookup(a, b)?.probe.latest)} · ←{' '}
                      {latencyText(lookup(b, a)?.probe.latest)}
                    </span>
                  </div>
                )
              }),
            )}
          </>
        )}
      </div>
    </Drawer>
  )
}
