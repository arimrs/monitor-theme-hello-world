import { Activity, ArrowDown, Database, History, Network, Radio, Wallet, CalendarDays } from 'lucide-react'
import { amount, bytes } from '../lib/protocol'
import { currency, financeTotals } from '../lib/finance'
import { meshStats, latencyText, lossText } from '../lib/mesh'
import type { FleetTrafficSummary } from '../lib/trafficLedger'
import type { BillingVisibility, Node } from '../lib/types'

export function HeroTelemetryDeck({
  nodes,
  traffic,
  stats,
  finance,
  base,
  canShowFinance,
  canShowExpiry,
  siteName,
  group,
  connection,
  loaded,
}: BillingVisibility & {
  nodes: Node[]
  traffic: FleetTrafficSummary
  stats: ReturnType<typeof meshStats>
  finance: ReturnType<typeof financeTotals>
  base: string
  siteName: string
  group?: string
  connection: string
  loaded: boolean
}) {
  const online = nodes.filter((n) => n.online).length,
    offline = nodes.length - online
  const speed = (key: 'net_rx' | 'net_tx') =>
    bytes(
      nodes.reduce((s, n) => s + amount(n.metrics?.[key]), 0),
      true,
    )
  const breakdown = (rx: number, tx: number) => `↓ ${bytes(rx)} · ↑ ${bytes(tx)}`
  const cells = [
    { icon: Activity, label: '在线节点', value: `${online} / ${nodes.length}`, detail: `${offline} 台离线` },
    {
      icon: ArrowDown,
      label: '实时网速',
      value: '↓ ' + speed('net_rx'),
      detail: '↑ ' + speed('net_tx') + ' 上行',
    },
    {
      icon: Database,
      label: '本月流量',
      value: bytes(traffic.monthTotal),
      detail: breakdown(traffic.monthRx, traffic.monthTx),
      badge: traffic.retiredMonthBytes > 0 ? `+含 ${traffic.retiredCount} 台已删` : '',
    },
    {
      icon: History,
      label: '总流量 (累计核算)',
      value: bytes(traffic.allTimeTotal),
      detail: breakdown(traffic.totalRx, traffic.totalTx),
      badge: traffic.retiredTotalBytes > 0 ? `含 ${traffic.retiredCount} 台已删历史` : '',
    },
    {
      icon: Radio,
      label: '平均互联 RTT',
      value: stats.average === null ? '—' : latencyText(stats.average),
      detail: '互联可用率 ' + (stats.availability === null ? '—' : lossText(stats.availability)),
    },
    {
      icon: Network,
      label: '互联链路',
      value: `${stats.measured} / ${stats.possible}`,
      detail: '已测链路 / 节点对',
    },
    ...(canShowFinance
      ? [
          { icon: Wallet, label: '总剩余价值', value: currency(finance.remaining, base), detail: '基准 ' + base },
          {
            icon: CalendarDays,
            label: canShowExpiry ? '月均摊 / 临期' : '月均摊',
            value: currency(finance.monthly, base) + '/月',
            detail: canShowExpiry ? `${finance.ending} 台 7天内到期` : '基准 ' + base,
          },
        ]
      : canShowExpiry
        ? [{ icon: CalendarDays, label: '临期', value: `${finance.ending} 台`, detail: '7 天内到期' }]
        : []),
  ]
  return (
    <section className="telemetry-deck" aria-label={siteName}>
      <header className="deck-header">
        <span className="deck-live">
          {connection === 'live' ? '实时' : connection === 'polling' ? '轮询' : '连接中'}
        </span>
        <strong>{siteName}</strong>
        {group && <small>{group}</small>}
        <small className="deck-health">
          {offline ? offline + ' 台离线' : online + '/' + nodes.length + ' 在线'}
        </small>
      </header>
      <div className="deck-grid">
        {cells.map(({ icon: Icon, label, value, detail, badge }) => (
          <article key={label} className="glass deck-tile">
            <span className="deck-label">
              <span>{label}</span>
              <Icon size={15} aria-hidden="true" />
            </span>
            <b>{loaded ? value : '—'}</b>
            <small>{detail}</small>
            {badge && <em>{badge}</em>}
          </article>
        ))}
      </div>
    </section>
  )
}
