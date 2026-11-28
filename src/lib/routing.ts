import { cityNameEn, cityRules, nodeGeo, validCoords } from './geo'
import { asnFor, type MeshLink } from './mesh'
import { finite, str } from './protocol'
import type { Geo, MetaMap, Node } from './types'

export type RouteHop = {
  city: string
  country?: string
  lat: number
  lng: number
  ixp?: string
  asn?: string
  rtt: number
  segmentMs: number
  isEndpoint?: boolean
}

export type RouteStatus = 'direct' | 'cable' | 'detour' | 'pending'

export type RouteTrace = {
  key: string
  from: Node
  to: Node
  directKm: number
  routeKm: number
  directFiberRtt: number
  measuredRtt: number | null
  reverseRtt: number | null
  detourMs: number
  detourRatio: number
  status: RouteStatus
  source: 'measured' | 'inferred'
  corridorName: string
  hops: RouteHop[]
}

export type CustomHopInput = {
  city: string
  country?: string
  lat: number
  lng: number
  ixp?: string
  asn?: string
  rtt?: number
}

type Hub = { code: string; city: string; country: string; lat: number; lng: number; ixp: string }

const HUBS: Record<string, Hub> = {
  AMS: { code: 'AMS', city: 'Amsterdam', country: 'NL', lat: 52.3676, lng: 4.9041, ixp: 'AMS-IX' },
  FRA: { code: 'FRA', city: 'Frankfurt', country: 'DE', lat: 50.1109, lng: 8.6821, ixp: 'DE-CIX' },
  LON: { code: 'LON', city: 'London', country: 'GB', lat: 51.5072, lng: -0.1276, ixp: 'LINX' },
  MRS: { code: 'MRS', city: 'Marseille', country: 'FR', lat: 43.2965, lng: 5.3698, ixp: 'Marseille Cable Landing' },
  DXB: { code: 'DXB', city: 'Dubai', country: 'AE', lat: 25.2048, lng: 55.2708, ixp: '海缆中东枢纽' },
  BOM: { code: 'BOM', city: 'Mumbai', country: 'IN', lat: 19.076, lng: 72.8777, ixp: 'Mumbai Cable Landing' },
  SIN: { code: 'SIN', city: 'Singapore', country: 'SG', lat: 1.3521, lng: 103.8198, ixp: 'Equinix SG / SGIX' },
  HKG: { code: 'HKG', city: 'Hong Kong', country: 'HK', lat: 22.3193, lng: 114.1694, ixp: 'HKIX' },
  TYO: { code: 'TYO', city: 'Tokyo', country: 'JP', lat: 35.6762, lng: 139.6503, ixp: 'JPIX / BBIX' },
  EWR: { code: 'EWR', city: 'New York', country: 'US', lat: 40.7128, lng: -74.006, ixp: 'NYIIX / Equinix NY' },
  IAD: { code: 'IAD', city: 'Ashburn', country: 'US', lat: 39.0438, lng: -77.4874, ixp: 'Equinix DC' },
  YYZ: { code: 'YYZ', city: 'Toronto', country: 'CA', lat: 43.6532, lng: -79.3832, ixp: 'TorIX' },
  ORD: { code: 'ORD', city: 'Chicago', country: 'US', lat: 41.8781, lng: -87.6298, ixp: 'Equinix CH' },
  SJC: { code: 'SJC', city: 'San Jose', country: 'US', lat: 37.3382, lng: -121.8863, ixp: 'Equinix SV' },
  LAX: { code: 'LAX', city: 'Los Angeles', country: 'US', lat: 34.0522, lng: -118.2437, ixp: 'Any2West' },
  SEA: { code: 'SEA', city: 'Seattle', country: 'US', lat: 47.6062, lng: -122.3321, ixp: 'SIX' },
}

const rad = Math.PI / 180

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const sinLat = Math.sin(dLat / 2)
  const sinLng = Math.sin(dLng / 2)
  const h = sinLat * sinLat + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * sinLng * sinLng
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)))
}

export function directFiberBaselineMs(km: number) {
  // Optical fiber propagation (~200 km/ms one-way => 100 km/ms RTT) + ~4ms switching floor.
  return km < 80 ? Math.max(1, Math.round((km / 100 + 0.5) * 10) / 10) : Math.round((km / 100 + 4) * 10) / 10
}

type Region = 'EU' | 'NA_E' | 'NA_W' | 'AS_E' | 'AS_SE' | 'OTHER'

function regionOf(geo: Geo, country?: string): Region {
  const cc = str(country).toUpperCase()
  if (['NL', 'GB', 'DE', 'FR', 'CH', 'FI', 'PL', 'IT', 'ES', 'SE', 'NO', 'AT', 'BE', 'LU', 'IE'].includes(cc))
    return 'EU'
  if (['JP', 'KR', 'TW', 'HK', 'CN'].includes(cc)) return 'AS_E'
  if (['SG', 'MY', 'TH', 'VN', 'ID', 'PH', 'AU', 'NZ'].includes(cc)) return 'AS_SE'
  if (['US', 'CA', 'MX'].includes(cc)) return geo.lng < -102 ? 'NA_W' : 'NA_E'
  if (geo.lng >= -15 && geo.lng <= 45 && geo.lat >= 34) return 'EU'
  if (geo.lng < -102 && geo.lat >= 15) return 'NA_W'
  if (geo.lng >= -102 && geo.lng < -45 && geo.lat >= 15) return 'NA_E'
  if (geo.lng >= 95 && geo.lat >= 20) return 'AS_E'
  if (geo.lng >= 95 && geo.lat < 20) return 'AS_SE'
  return 'OTHER'
}

type Corridor = { name: string; hubs: string[] }

function candidateCorridors(fromReg: Region, toReg: Region): Corridor[] {
  const key = `${fromReg}->${toReg}`
  const reverseKey = `${toReg}->${fromReg}`
  const table: Record<string, Corridor[]> = {
    'EU->AS_E': [
      { name: '欧美跨洋绕行（大西洋 + 北美陆缆 + 太平洋）', hubs: ['LON', 'EWR', 'SJC'] },
      { name: '欧亚海缆走廊（地中海 + 红海 + 印度洋）', hubs: ['FRA', 'MRS', 'BOM', 'SIN'] },
      { name: '欧亚南线海缆（Marseille + Singapore + Hong Kong）', hubs: ['MRS', 'DXB', 'SIN', 'HKG'] },
    ],
    'EU->AS_SE': [
      { name: '欧亚主干海缆（Marseille + Dubai + Mumbai）', hubs: ['FRA', 'MRS', 'DXB', 'BOM'] },
      { name: '欧亚直连海缆（Marseille + Mumbai）', hubs: ['MRS', 'BOM'] },
      { name: '跨美绕行（London + New York + San Jose）', hubs: ['LON', 'EWR', 'SJC', 'TYO'] },
    ],
    'EU->NA_E': [
      { name: '跨大西洋主干（London + New York）', hubs: ['LON', 'EWR'] },
      { name: '跨大西洋北线（London）', hubs: ['LON'] },
    ],
    'EU->NA_W': [
      { name: '欧美跨陆走廊（London + New York + Chicago）', hubs: ['LON', 'EWR', 'ORD'] },
      { name: '欧美中转走廊（New York + San Jose）', hubs: ['EWR', 'SJC'] },
    ],
    'NA_E->NA_W': [
      { name: '北美横贯陆缆（Chicago）', hubs: ['ORD'] },
      { name: '北美东岸中转（Ashburn + Chicago）', hubs: ['IAD', 'ORD'] },
    ],
    'NA_E->AS_E': [
      { name: '美东经美西跨太平洋（Chicago + San Jose）', hubs: ['ORD', 'SJC'] },
      { name: '美东经Seattle跨太平洋（Seattle）', hubs: ['SEA'] },
    ],
    'NA_E->AS_SE': [
      { name: '美东经美西－Tokyo 海缆（San Jose + Tokyo）', hubs: ['ORD', 'SJC', 'TYO'] },
      { name: '美东经欧洲-海缆（London + Marseille + Mumbai）', hubs: ['LON', 'MRS', 'BOM'] },
    ],
    'NA_W->AS_E': [
      { name: '跨太平洋北线（Seattle）', hubs: ['SEA'] },
      { name: '跨太平洋直连（San Jose）', hubs: ['SJC'] },
    ],
    'NA_W->AS_SE': [
      { name: '跨太平洋经 Tokyo 海缆（Tokyo）', hubs: ['TYO'] },
      { name: '跨太平洋经 Hong Kong 海缆（Tokyo + Hong Kong）', hubs: ['TYO', 'HKG'] },
    ],
    'AS_E->AS_SE': [
      { name: '亚太海缆走廊（Hong Kong）', hubs: ['HKG'] },
    ],
    'EU->EU': [
      { name: '欧洲核心 IX 互联（Frankfurt）', hubs: ['FRA'] },
    ],
    'NA_E->NA_E': [
      { name: '北美东岸 IX 互联（New York）', hubs: ['EWR'] },
    ],
  }
  if (table[key]) return table[key]
  if (table[reverseKey]) return table[reverseKey].map((c) => ({ name: c.name, hubs: [...c.hubs].reverse() }))
  return []
}

function dedupeWaypoints(from: Geo, to: Geo, hubCodes: string[]): Hub[] {
  const result: Hub[] = []
  for (const code of hubCodes) {
    const hub = HUBS[code]
    if (!hub) continue
    if (haversineKm(from, hub) < 260 || haversineKm(to, hub) < 260) continue
    if (result.some((h) => haversineKm(h, hub) < 220)) continue
    result.push(hub)
  }
  return result
}

function pathDistance(points: { lat: number; lng: number }[]) {
  let total = 0
  for (let i = 1; i < points.length; i++) total += haversineKm(points[i - 1], points[i])
  return total
}

export function parseRouteHops(raw: unknown): Record<string, CustomHopInput[]> {
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, CustomHopInput[]> = {}
    const coordinate = (value: unknown) =>
      typeof value === 'string' && value.trim() ? Number(value) : finite(value) ? value : NaN
    for (const [k, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (k === '__proto__' || !Array.isArray(value)) continue
      const list: CustomHopInput[] = []
      for (const item of value) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Record<string, unknown>
        const city = cityNameEn(str(rec.city).slice(0, 60))
        const lat = coordinate(rec.lat)
        const lng = coordinate(rec.lng)
        if (!city || !validCoords(lat, lng)) continue
        list.push({
          city,
          country: str(rec.country).trim().toUpperCase().slice(0, 2) || undefined,
          lat,
          lng,
          ixp: str(rec.ixp).trim().slice(0, 48) || undefined,
          asn: str(rec.asn).trim().slice(0, 24) || undefined,
          rtt: finite(rec.rtt) && rec.rtt >= 0 ? rec.rtt : undefined,
        })
      }
      if (list.length >= 2) out[k] = list
    }
    return out
  } catch {
    return {}
  }
}

export function serializeHopKey(fromId: Node['id'], toId: Node['id']) {
  return `${fromId}->${toId}`
}

function triangleErrorForHub(
  hub: Hub,
  sourceId: string,
  targetId: string,
  measuredRtt: number,
  allLinks: MeshLink[],
): number | null {
  // Find if the user's own VPS fleet has a node sitting near this transit hub.
  let bestErr: number | null = null
  for (const l1 of allLinks) {
    if (String(l1.source.id) !== sourceId || l1.probe.latest === null || !l1.targetGeo) continue
    if (haversineKm(l1.targetGeo, hub) > 450) continue
    const midId = String(l1.target.id)
    if (midId === targetId) continue
    const l2 = allLinks.find(
      (x) => String(x.source.id) === midId && String(x.target.id) === targetId && x.probe.latest !== null,
    )
    if (!l2 || l2.probe.latest === null) continue
    const sum = l1.probe.latest + l2.probe.latest
    const err = Math.abs(sum - measuredRtt)
    if (bestErr === null || err < bestErr) bestErr = err
  }
  return bestErr
}

function distributeHops(
  endpoints: { from: Node; to: Node; fromGeo: Geo; toGeo: Geo; fromAsn: string; toAsn: string },
  mids: Hub[],
  measuredRtt: number | null,
): RouteHop[] {
  const rawPoints = [
    {
      city: endpoints.fromGeo.city,
      country: str(endpoints.from.country).toUpperCase() || undefined,
      lat: endpoints.fromGeo.lat,
      lng: endpoints.fromGeo.lng,
      asn: endpoints.fromAsn || undefined,
      ixp: '源机房',
      isEndpoint: true,
    },
    ...mids.map((h) => ({
      city: h.city,
      country: h.country,
      lat: h.lat,
      lng: h.lng,
      ixp: h.ixp,
      asn: undefined,
      isEndpoint: false,
    })),
    {
      city: endpoints.toGeo.city,
      country: str(endpoints.to.country).toUpperCase() || undefined,
      lat: endpoints.toGeo.lat,
      lng: endpoints.toGeo.lng,
      asn: endpoints.toAsn || undefined,
      ixp: '目标机房',
      isEndpoint: true,
    },
  ]
  const segKm = rawPoints.map((p, i) => (i === 0 ? 0 : Math.max(10, haversineKm(rawPoints[i - 1], p))))
  const totalKm = segKm.reduce((a, b) => a + b, 0) || 1
  const targetTotal = measuredRtt ?? directFiberBaselineMs(totalKm)
  let accKm = 0
  let prevRtt = 0
  return rawPoints.map((p, i) => {
    accKm += segKm[i]
    const rtt =
      i === 0
        ? 0
        : i === rawPoints.length - 1
          ? Math.round(targetTotal * 10) / 10
          : Math.round(((accKm / totalKm) * targetTotal) * 10) / 10
    const clampedRtt = Math.max(prevRtt, rtt)
    const segmentMs = i === 0 ? 0 : Math.round((clampedRtt - prevRtt) * 10) / 10
    prevRtt = clampedRtt
    return { ...p, rtt: clampedRtt, segmentMs }
  })
}

export function computeRouteTrace(
  link: MeshLink,
  allLinks: MeshLink[],
  meta: MetaMap,
  customHopsMap: Record<string, CustomHopInput[]>,
): RouteTrace | null {
  const fromGeo = link.sourceGeo
  const toGeo = link.targetGeo
  if (!fromGeo || !toGeo) return null

  const fromId = String(link.source.id)
  const toId = String(link.target.id)
  const fromAsn = link.sourceAsn || asnFor(link.source, meta[fromId]).asn
  const toAsn = link.targetAsn || asnFor(link.target, meta[toId]).asn
  const directKm = Math.round(haversineKm(fromGeo, toGeo))
  const directFiberRtt = directFiberBaselineMs(directKm)
  const measuredRtt = link.probe.latest
  const reverseRtt = link.reverse?.latest ?? null

  const custom =
    customHopsMap[serializeHopKey(link.source.id, link.target.id)] ??
    customHopsMap[`${fromId}-${toId}`]

  if (custom && custom.length >= 2) {
    let prev = 0
    const hops: RouteHop[] = custom.map((h, i) => {
      const rtt =
        h.rtt !== undefined
          ? Math.round(h.rtt * 10) / 10
          : i === 0
            ? 0
            : i === custom.length - 1 && measuredRtt !== null
              ? measuredRtt
              : Math.round(((i / (custom.length - 1)) * (measuredRtt ?? directFiberRtt)) * 10) / 10
      const clamped = Math.max(prev, rtt)
      const segmentMs = i === 0 ? 0 : Math.round((clamped - prev) * 10) / 10
      prev = clamped
      return {
        city: h.city,
        country: h.country,
        lat: h.lat,
        lng: h.lng,
        ixp: h.ixp,
        asn: h.asn ?? (i === 0 ? fromAsn : i === custom.length - 1 ? toAsn : undefined),
        rtt: clamped,
        segmentMs,
        isEndpoint: i === 0 || i === custom.length - 1,
      }
    })
    const routeKm = Math.round(pathDistance(hops))
    const effRtt = measuredRtt ?? hops[hops.length - 1]?.rtt ?? directFiberRtt
    const detourMs = Math.max(0, Math.round((effRtt - directFiberRtt) * 10) / 10)
    const detourRatio = Math.round((effRtt / Math.max(directFiberRtt, 1)) * 100) / 100
    const status: RouteStatus =
      hops.length <= 2 && detourRatio <= 1.3 ? 'direct' : detourRatio > 1.65 ? 'detour' : 'cable'
    return {
      key: link.key,
      from: link.source,
      to: link.target,
      directKm,
      routeKm,
      directFiberRtt,
      measuredRtt,
      reverseRtt,
      detourMs,
      detourRatio,
      status,
      source: 'measured',
      corridorName: '自定义实测路由跳点',
      hops,
    }
  }

  if (measuredRtt === null) {
    const hops = distributeHops(
      { from: link.source, to: link.target, fromGeo, toGeo, fromAsn, toAsn },
      [],
      null,
    )
    return {
      key: link.key,
      from: link.source,
      to: link.target,
      directKm,
      routeKm: directKm,
      directFiberRtt,
      measuredRtt: null,
      reverseRtt,
      detourMs: 0,
      detourRatio: 1,
      status: 'pending',
      source: 'inferred',
      corridorName: '探测超时 / 待测',
      hops,
    }
  }

  const detourMs = Math.max(0, Math.round((measuredRtt - directFiberRtt) * 10) / 10)
  const detourRatio = Math.round((measuredRtt / Math.max(directFiberRtt, 1)) * 100) / 100

  // Short-haul or tight RTT: direct fiber connection.
  if (directKm < 900 || (detourRatio <= 1.28 && detourMs <= 16)) {
    const hops = distributeHops(
      { from: link.source, to: link.target, fromGeo, toGeo, fromAsn, toAsn },
      [],
      measuredRtt,
    )
    return {
      key: link.key,
      from: link.source,
      to: link.target,
      directKm,
      routeKm: directKm,
      directFiberRtt,
      measuredRtt,
      reverseRtt,
      detourMs,
      detourRatio,
      status: 'direct',
      source: 'inferred',
      corridorName: directKm < 500 ? '同区直连光纤' : '直连骨干链路',
      hops,
    }
  }

  const fromReg = regionOf(fromGeo, link.source.country)
  const toReg = regionOf(toGeo, link.target.country)
  const candidates = candidateCorridors(fromReg, toReg)

  let bestMids: Hub[] = []
  let bestName = detourRatio > 1.65 ? '跨洲海缆绕行' : '海缆/骨干中转'
  let bestScore = Infinity

  for (const corridor of candidates) {
    const mids = dedupeWaypoints(fromGeo, toGeo, corridor.hubs)
    if (!mids.length) continue
    const pts = [fromGeo, ...mids, toGeo]
    const km = pathDistance(pts)
    const modelRtt = directFiberBaselineMs(km)
    let score = Math.abs(modelRtt - measuredRtt)
    // Bonus when intermediate cities match real measured fleet triangle inequality.
    let triSum = 0
    let triCount = 0
    for (const hub of mids) {
      const err = triangleErrorForHub(hub, fromId, toId, measuredRtt, allLinks)
      if (err !== null) {
        triSum += err
        triCount++
      }
    }
    if (triCount > 0) score = score * 0.45 + (triSum / triCount) * 0.55
    if (score < bestScore) {
      bestScore = score
      bestMids = mids
      bestName = corridor.name
    }
  }

  const hops = distributeHops(
    { from: link.source, to: link.target, fromGeo, toGeo, fromAsn, toAsn },
    bestMids,
    measuredRtt,
  )
  const routeKm = Math.round(pathDistance(hops))
  const status: RouteStatus =
    bestMids.length === 0 ? 'direct' : detourRatio > 1.55 || detourMs > 45 ? 'detour' : 'cable'

  return {
    key: link.key,
    from: link.source,
    to: link.target,
    directKm,
    routeKm,
    directFiberRtt,
    measuredRtt,
    reverseRtt,
    detourMs,
    detourRatio,
    status,
    source: 'inferred',
    corridorName: bestName,
    hops,
  }
}

export function buildRouteMap(
  links: MeshLink[],
  meta: MetaMap,
  customHopsJson: string,
): Map<string, RouteTrace> {
  const customHops = parseRouteHops(customHopsJson)
  const map = new Map<string, RouteTrace>()
  for (const link of links) {
    const trace = computeRouteTrace(link, links, meta, customHops)
    if (trace) map.set(link.key, trace)
  }
  return map
}

export function routeStatusLabel(status: RouteStatus) {
  switch (status) {
    case 'direct':
      return '直连'
    case 'cable':
      return '海缆中转'
    case 'detour':
      return '跨区绕路'
    default:
      return '待测'
  }
}

export function routeCitiesSummary(trace: RouteTrace) {
  return trace.hops.map((h) => h.city).join(' → ')
}

export function resolveGeoForNode(node: Node, meta: MetaMap, rulesText: string) {
  return nodeGeo(node, meta[String(node.id)], cityRules(rulesText))
}
