import { useEffect, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { trafficForecast } from '../lib/traffic'
import type { Finance } from '../lib/finance'
import { categoryFor } from '../lib/backhaul'
import { asnFor, type MeshLink, type Probe } from '../lib/mesh'
import type { BillingVisibility, Node, MetaMap } from '../lib/types'

export type FleetData = BillingVisibility & {
  nodes: Node[]
  meta: MetaMap
  ledger: Map<string, Finance>
  probes: ReadonlyMap<string, Probe[]>
  links: MeshLink[]
  mapping: Record<string, unknown>
}
function snapshotFinance(finance: Finance | undefined, { canShowFinance, canShowExpiry }: BillingVisibility) {
  if (!finance || (!canShowFinance && !canShowExpiry)) return undefined
  const {
    price, code, cycle, months, cycleDays, remaining, monthly, label, baseRemaining, cnyRemaining, baseMonthly,
    days, fraction, renew, inferredRenew, expire,
  } = finance
  return {
    ...(canShowFinance && { price, code, cycle, months, cycleDays, remaining, monthly, label, baseRemaining, cnyRemaining, baseMonthly }),
    ...(canShowExpiry && { days, fraction, renew, inferredRenew, expire }),
  }
}
export function backhaulFor(node: Node, { nodes, probes, mapping }: FleetData) {
  return (probes.get(String(node.id)) ?? [])
    .map(({ name, id, latest, band, loss }) => ({
      name,
      category: categoryFor({ id, name }, node, nodes, mapping),
      latest,
      band,
      loss,
    }))
    .filter((p) => p.category !== 'mesh')
}
export function buildSnapshot(data: FleetData) {
  const { nodes, meta, ledger, links } = data
  const directions = new Map(links.map((link) => [link.key, link]))
  return {
    capturedAt: new Date().toISOString(),
    nodes: nodes.map((n) => ({
      id: n.id,
      name: n.name,
      online: n.online,
      country: n.country,
      asn: asnFor(n, meta[String(n.id)]),
      specs: { cpu: n.cpu_name, cores: n.cpu_cores, arch: n.arch, os: n.os, kernel: n.kernel, virt: n.virt },
      metrics: n.metrics,
      traffic: {
        ...trafficForecast(n),
        month_rx: n.month_rx,
        month_tx: n.month_tx,
        total_rx: n.total_rx,
        total_tx: n.total_tx,
        resetDay: n.traffic_reset_day,
        localPreview: !!n.simulatedTraffic,
      },
      finance: snapshotFinance(ledger.get(String(n.id)), data),
      backhaul: backhaulFor(n, data),
    })),
    mesh: {
      nodeIds: nodes.map((n) => n.id),
      matrix: nodes.map((a) =>
        nodes.map((b) => {
          const link = directions.get(JSON.stringify([String(a.id), String(b.id)]))
          return link
            ? {
                rtt: link.probe.latest,
                loss: link.probe.loss,
                band: link.probe.band,
                ts: link.probe.ts,
                sourceAsn: link.sourceAsn,
                targetAsn: link.targetAsn,
              }
            : null
        }),
      ),
    },
  }
}
export function exportSnapshot(data: FleetData) {
  const snapshot = buildSnapshot(data)
  const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'hello-world-' + snapshot.capturedAt.slice(0, 10) + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function BackToTop() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const scroll = () => setVisible(scrollY > 400)
    scroll()
    window.addEventListener('scroll', scroll, { passive: true })
    return () => window.removeEventListener('scroll', scroll)
  }, [])
  return visible ? (
    <button
      className="control back-top"
      aria-label="返回顶部"
      onClick={() =>
        window.scrollTo({
          top: 0,
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        })
      }
    >
      <ArrowUp size={14} />
      顶部
    </button>
  ) : null
}
