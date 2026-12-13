import { cityNameEn, cityRules, haversineKm, nodeGeo, validCoords } from './geo'
import { asnFor, type MeshLink } from './mesh'
import { safeKey, finite, str } from './protocol'
import type { Geo, MetaMap, Node } from './types'

export { haversineKm } from './geo'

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
  LON: { code: 'LON', city: 'London', country: 'GB', lat: 51.5074, lng: -0.1278, ixp: 'LINX' },
  MRS: { code: 'MRS', city: 'Marseille', country: 'FR', lat: 43.2965, lng: 5.3698, ixp: 'Marseille Cable Landing' },
  DXB: { code: 'DXB', city: 'Dubai', country: 'AE', lat: 25.2048, lng: 55.2708, ixp: 'Middle East IX / DXB' },
  IST: { code: 'IST', city: 'Istanbul', country: 'TR', lat: 41.008, lng: 28.978, ixp: 'DE-CIX Istanbul' },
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
  MIA: { code: 'MIA', city: 'Miami', country: 'US', lat: 25.7617, lng: -80.1918, ixp: 'Miami Cable Landing' },
  SAO: { code: 'SAO', city: 'Sao Paulo', country: 'BR', lat: -23.55, lng: -46.633, ixp: 'IX.br Sao Paulo' },
  FOR: { code: 'FOR', city: 'Fortaleza', country: 'BR', lat: -3.732, lng: -38.527, ixp: 'Fortaleza Cable Landing' },
  LIS: { code: 'LIS', city: 'Lisbon', country: 'PT', lat: 38.7223, lng: -9.1393, ixp: 'Lisbon Cable Landing' },
  SYD: { code: 'SYD', city: 'Sydney', country: 'AU', lat: -33.869, lng: 151.209, ixp: 'Equinix Sydney / IX Australia' },
  PER: { code: 'PER', city: 'Perth', country: 'AU', lat: -31.952, lng: 115.861, ixp: 'Perth Cable Landing' },
}

export function directFiberBaselineMs(km: number) {
  // Optical fiber propagation (~200 km/ms one-way => 100 km/ms RTT) + ~4ms switching floor.
  return km < 80 ? Math.max(1, Math.round((km / 100 + 0.5) * 10) / 10) : Math.round((km / 100 + 4) * 10) / 10
}

type Region = 'EU' | 'NA_E' | 'NA_W' | 'AS_E' | 'AS_SE' | 'OC' | 'SA' | 'ME' | 'AS_S' | 'OTHER'

function regionOf(geo: Geo, country?: string): Region {
  const cc = str(country).trim().toUpperCase()
  if (cc === 'RU') return geo.lng < 60 ? 'EU' : 'AS_E'
  if (['NL', 'GB', 'UK', 'DE', 'FR', 'CH', 'FI', 'PL', 'IT', 'ES', 'SE', 'NO', 'AT', 'BE', 'LU', 'IE', 'PT', 'DK', 'CZ', 'RO'].includes(cc))
    return 'EU'
  if (['JP', 'KR', 'TW', 'HK', 'CN'].includes(cc)) return 'AS_E'
  if (['SG', 'MY', 'TH', 'VN', 'ID', 'PH'].includes(cc)) return 'AS_SE'
  if (['AU', 'NZ', 'FJ', 'NC', 'PG'].includes(cc)) return 'OC'
  if (['BR', 'CL', 'AR', 'CO', 'PE', 'EC', 'UY', 'VE', 'PY', 'BO', 'GY', 'SR'].includes(cc)) return 'SA'
  if (['AE', 'TR', 'SA', 'QA', 'BH', 'KW', 'OM', 'IL', 'JO', 'IQ', 'IR'].includes(cc)) return 'ME'
  if (['IN', 'PK', 'BD', 'LK', 'NP', 'MV'].includes(cc)) return 'AS_S'
  if (['US', 'CA', 'MX'].includes(cc)) return geo.lng < -102 ? 'NA_W' : 'NA_E'
  if (geo.lat < -12 && (geo.lng >= 110 || geo.lng < -170)) return 'OC'
  if (geo.lat < 13 && geo.lng >= -82 && geo.lng < -34) return 'SA'
  if (geo.lat >= 12 && geo.lat <= 42 && geo.lng >= 25 && geo.lng < 63) return 'ME'
  if (geo.lat >= 5 && geo.lat <= 34 && geo.lng >= 63 && geo.lng < 95) return 'AS_S'
  if (geo.lng >= -15 && geo.lng <= 45 && geo.lat >= 34) return 'EU'
  if (geo.lng < -102 && geo.lat >= 15) return 'NA_W'
  if (geo.lng >= -102 && geo.lng < -45 && geo.lat >= 15) return 'NA_E'
  if (geo.lng >= 95 && geo.lat >= 20) return 'AS_E'
  if (geo.lng >= 95 && geo.lat < 20) return 'AS_SE'
  return 'OTHER'
}

type Corridor = { name: string; hubs: string[] }

const corridors: Record<string, Corridor[]> = {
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
  'EU->OC': [
    { name: '欧洲至大洋洲海缆（Marseille + Singapore + Perth）', hubs: ['MRS', 'BOM', 'SIN', 'PER'] },
    { name: '欧洲经北美至大洋洲（New York + Los Angeles + Sydney）', hubs: ['EWR', 'LAX', 'SYD'] },
  ],
  'NA_E->OC': [
    { name: '北美东岸至大洋洲（Los Angeles + Sydney）', hubs: ['LAX', 'SYD'] },
  ],
  'NA_W->OC': [
    { name: '南太平洋海缆（Los Angeles + Sydney）', hubs: ['LAX', 'SYD'] },
  ],
  'AS_E->OC': [
    { name: '东亚至大洋洲海缆（Tokyo + Sydney）', hubs: ['TYO', 'SYD'] },
    { name: '东亚经东南亚至大洋洲（Hong Kong + Singapore + Perth）', hubs: ['HKG', 'SIN', 'PER'] },
  ],
  'AS_SE->OC': [
    { name: '东南亚至大洋洲海缆（Singapore + Perth）', hubs: ['SIN', 'PER'] },
    { name: '东南亚至澳洲东岸（Singapore + Sydney）', hubs: ['SIN', 'SYD'] },
  ],
  'OC->OC': [
    { name: '大洋洲骨干（Sydney）', hubs: ['SYD'] },
  ],
  'SA->OC': [
    { name: '南美经北美至大洋洲（Miami + Los Angeles + Sydney）', hubs: ['SAO', 'MIA', 'LAX', 'SYD'] },
  ],
  'SA->EU': [
    { name: '南大西洋海缆（Fortaleza + Lisbon）', hubs: ['SAO', 'FOR', 'LIS'] },
    { name: '南美经北美至欧洲（Miami + New York）', hubs: ['SAO', 'MIA', 'EWR', 'LON'] },
  ],
  'SA->NA_E': [
    { name: '美洲东岸海缆（Sao Paulo + Miami）', hubs: ['SAO', 'MIA'] },
  ],
  'SA->NA_W': [
    { name: '南美经北美骨干（Sao Paulo + Miami + Los Angeles）', hubs: ['SAO', 'MIA', 'LAX'] },
  ],
  'SA->AS_E': [
    { name: '南美经北美跨太平洋（Miami + Los Angeles + Tokyo）', hubs: ['SAO', 'MIA', 'LAX', 'TYO'] },
  ],
  'SA->AS_SE': [
    { name: '南美经北美至东南亚（Miami + Los Angeles + Singapore）', hubs: ['SAO', 'MIA', 'LAX', 'SIN'] },
  ],
  'SA->AS_S': [
    { name: '南美经欧洲至南亚（Fortaleza + Lisbon + Mumbai）', hubs: ['SAO', 'FOR', 'LIS', 'MRS', 'BOM'] },
  ],
  'SA->ME': [
    { name: '南美经欧洲至中东（Fortaleza + Lisbon + Dubai）', hubs: ['SAO', 'FOR', 'LIS', 'MRS', 'DXB'] },
  ],
  'SA->SA': [
    { name: '南美东岸骨干（Sao Paulo）', hubs: ['SAO'] },
  ],
  'EU->ME': [
    { name: '欧洲至中东海缆（Marseille + Dubai）', hubs: ['MRS', 'DXB'] },
    { name: '欧洲至中东陆海走廊（Frankfurt + Istanbul + Dubai）', hubs: ['FRA', 'IST', 'DXB'] },
  ],
  'EU->AS_S': [
    { name: '欧洲至南亚海缆（Marseille + Dubai + Mumbai）', hubs: ['MRS', 'DXB', 'BOM'] },
  ],
  'NA_E->ME': [
    { name: '北美经欧洲至中东（New York + London + Marseille + Dubai）', hubs: ['EWR', 'LON', 'MRS', 'DXB'] },
  ],
  'NA_W->ME': [
    { name: '北美西岸经欧洲至中东（New York + Marseille + Dubai）', hubs: ['EWR', 'MRS', 'DXB'] },
  ],
  'NA_E->AS_S': [
    { name: '北美经欧洲至南亚（London + Marseille + Dubai + Mumbai）', hubs: ['LON', 'MRS', 'DXB', 'BOM'] },
  ],
  'NA_W->AS_S': [
    { name: '北美西岸经亚洲至南亚（Tokyo + Singapore + Mumbai）', hubs: ['TYO', 'SIN', 'BOM'] },
  ],
  'ME->AS_S': [
    { name: '阿拉伯海海缆（Dubai + Mumbai）', hubs: ['DXB', 'BOM'] },
  ],
  'ME->AS_E': [
    { name: '中东至东亚海缆（Dubai + Mumbai + Singapore + Hong Kong）', hubs: ['DXB', 'BOM', 'SIN', 'HKG'] },
  ],
  'ME->AS_SE': [
    { name: '中东至东南亚海缆（Dubai + Mumbai + Singapore）', hubs: ['DXB', 'BOM', 'SIN'] },
  ],
  'ME->OC': [
    { name: '中东至大洋洲海缆（Dubai + Mumbai + Singapore + Perth）', hubs: ['DXB', 'BOM', 'SIN', 'PER', 'SYD'] },
  ],
  'AS_S->AS_E': [
    { name: '南亚至东亚海缆（Mumbai + Singapore + Hong Kong）', hubs: ['BOM', 'SIN', 'HKG'] },
  ],
  'AS_S->AS_SE': [
    { name: '南亚至东南亚海缆（Mumbai + Singapore）', hubs: ['BOM', 'SIN'] },
  ],
  'AS_S->OC': [
    { name: '印度洋海缆（Mumbai + Singapore + Perth）', hubs: ['BOM', 'SIN', 'PER', 'SYD'] },
  ],
  'EU->EU': [
    { name: '欧洲核心 IX 互联（Frankfurt）', hubs: ['FRA'] },
  ],
  'NA_E->NA_E': [
    { name: '北美东岸 IX 互联（New York）', hubs: ['EWR'] },
  ],
}

function candidateCorridors(fromReg: Region, toReg: Region): Corridor[] {
  return corridors[`${fromReg}->${toReg}`] ??
    corridors[`${toReg}->${fromReg}`]?.map(({ name, hubs }) => ({ name, hubs: [...hubs].reverse() })) ?? []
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
      if (!safeKey(k) || !Array.isArray(value)) continue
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
      city: cityNameEn(endpoints.fromGeo.city),
      country: str(endpoints.from.country).toUpperCase() || undefined,
      lat: endpoints.fromGeo.lat,
      lng: endpoints.fromGeo.lng,
      asn: endpoints.fromAsn || undefined,
      ixp: 'Source datacenter',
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
      city: cityNameEn(endpoints.toGeo.city),
      country: str(endpoints.to.country).toUpperCase() || undefined,
      lat: endpoints.toGeo.lat,
      lng: endpoints.toGeo.lng,
      asn: endpoints.toAsn || undefined,
      ixp: 'Destination datacenter',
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
