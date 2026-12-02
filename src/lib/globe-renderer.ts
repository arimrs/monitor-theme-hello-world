import { geoEquirectangular, geoGraticule, geoOrthographic, geoPath } from 'd3-geo'
import { shadedEarth } from './earth-relief'
import { worldPolygons } from '../data/worldPolygons'
import { worldDots } from '../data/worldDots'
import { worldCities } from '../data/worldCities'
import { cityNameEn, greatCircle, unit, type Vector } from './geo'
import { arcLabelCandidates, clearsRoute, clearSpace, dotBox, placeLabel, popCandidates, waypointCandidates, type LabelBox } from './globe-labels'
import { latencyColor, latencyText, type MeshLink } from './mesh'
import type { RouteHop, RouteTrace } from './routing'
import type { Geo, GlobeMode, Node } from './types'

export type Beacon = { node: Node; geo: Geo; asn: string; pop: string }
export type Point = { x: number; y: number; z: number }
export type PositionedBeacon = Point & {
  beam: Beacon
  label?: LabelBox
}
export type ArcHit = { points: (Point | null)[]; link: MeshLink }
type EndpointHit = { x: number; y: number; radius: number; box?: LabelBox }
export type GlobeHits = { beacons: PositionedBeacon[]; endpoints: EndpointHit[]; arcs: ArcHit[] }
export type GlobeData = {
  beacons: Beacon[]
  links: MeshLink[]
  routes?: ReadonlyMap<string, RouteTrace>
  texture?: ImageData
}
export type View = {
  lon: number
  lat: number
  zoom: number
  time: number
  width: number
  height: number
  dpr: number
  mode: GlobeMode
  light: boolean
  accent: string
  focus?: string
  detailed?: boolean
  hover?: string
  motion: boolean
  showAsn: boolean
  interactive?: boolean
  topSafe?: number
  bottomSafe?: number
}

const rad = Math.PI / 180
const tau = Math.PI * 2
const tones: Record<string, string> = {
  green: '#22f3a8',
  cyan: '#38e0ff',
  amber: '#ffb84d',
  rose: '#ff6ca8',
  red: '#ff4d6d',
}
const darkTones: Record<string, string> = {
  green: '#007253',
  cyan: '#0369a1',
  amber: '#b45309',
  rose: '#be185d',
  red: '#be123c',
}

const arcCache = new WeakMap<Geo, WeakMap<Geo, Vector[]>>()
function arcVectors(from: Geo, to: Geo) {
  let map = arcCache.get(from)
  if (!map) {
    map = new WeakMap()
    arcCache.set(from, map)
  }
  const existing = map.get(to)
  if (existing) return existing
  const a = unit(from.lat, from.lng)
  const b = unit(to.lat, to.lng)
  const angle = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])))
  const points = Array.from({ length: 37 }, (_, step) => {
    const t = step / 36
    const height = 1 + Math.sin(t * Math.PI) * Math.min(0.36, 0.07 + angle * 0.14)
    const p = greatCircle(a, b, t)
    return [p[0] * height, p[1] * height, p[2] * height] as Vector
  })
  map.set(to, points)
  return points
}

function stroke(ctx: CanvasRenderingContext2D, points: (Point | null)[]) {
  let start = true
  ctx.beginPath()
  for (const point of points) {
    if (!point) {
      start = true
      continue
    }
    if (start) ctx.moveTo(point.x, point.y)
    else ctx.lineTo(point.x, point.y)
    start = false
  }
  ctx.stroke()
}

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, tau)
  ctx.fill()
}

type Dimensions = Pick<View, 'width' | 'height' | 'zoom'>
type Camera = Pick<View, 'lon' | 'lat' | 'zoom'>
const sphereRadius = ({ width, height, zoom }: Dimensions) => Math.min(width * 0.36, height * 0.385) * zoom
const mapScale = ({ width, height, zoom }: Dimensions) => Math.min(width / 405, height / 230) * zoom
export const clampGlobeZoom = (zoom: number) => Math.max(0.65, Math.min(4.8, zoom))
export const wheelZoomFactor = (deltaPixels: number) => Math.max(0.75, Math.min(1.35, Math.exp(-deltaPixels * 0.0014)))
export const shouldAutoRotate = (mode: GlobeMode, enabled: boolean, focus?: string) =>
  mode !== 'raster-flat' && enabled && !focus

export function clampGlobeLatitude(lat: number, view: Dimensions & Pick<View, 'mode'>) {
  const limit = view.mode === 'raster-flat' && view.width > 0 && view.height > 0
    ? Math.max(0, 90 - view.height / (2 * mapScale(view)))
    : 82
  return Math.max(-limit, Math.min(limit, lat))
}

export function zoomAtPointer(view: Camera & Dimensions & Pick<View, 'mode'>, factor: number, x: number, y: number): Camera {
  const zoom = clampGlobeZoom(view.zoom * factor)
  const next = { zoom, lon: view.lon, lat: view.lat }
  const flat = view.mode === 'raster-flat'
  const dx = x - view.width / 2
  const dy = view.height * (flat ? 0.5 : 0.49) - y
  if (flat) {
    const delta = 1 / mapScale(view) - 1 / mapScale({ ...view, zoom })
    next.lon += dx * delta
    next.lat += dy * delta
  } else {
    const radius = sphereRadius(view)
    const newRadius = radius * zoom / view.zoom
    if (Math.hypot(dx, dy) < Math.min(radius, newRadius)) {
      const east = dx / radius, up = dy / radius
      const forward = Math.sqrt(1 - east ** 2 - up ** 2)
      const sinLat = Math.sin(view.lat * rad), cosLat = Math.cos(view.lat * rad)
      const worldY = up * cosLat + forward * sinLat
      const lon = view.lon * rad + Math.atan2(east, forward * cosLat - up * sinLat)
      const newEast = dx / newRadius, newUp = dy / newRadius
      const newForward = Math.sqrt(1 - newEast ** 2 - newUp ** 2)
      const pitchRadius = Math.hypot(newUp, newForward)
      if (Math.abs(worldY) <= pitchRadius) {
        const pitch = Math.asin(worldY / pitchRadius)
        const angle = Math.atan2(newUp, newForward)
        // Both solutions keep the same latitude under the pointer. Use the closest camera pitch.
        const candidates = [pitch - angle, Math.PI - pitch - angle, -Math.PI - pitch - angle]
        const lat = candidates
          .filter((candidate) => Math.abs(candidate / rad) <= 82)
          .sort((a, b) => Math.abs(a / rad - view.lat) - Math.abs(b / rad - view.lat))[0]
        if (lat !== undefined) {
          next.lat = lat / rad
          next.lon = (lon - Math.atan2(newEast, newForward * Math.cos(lat) - newUp * Math.sin(lat))) / rad
        }
      }
    }
  }
  next.lat = clampGlobeLatitude(next.lat, { ...view, zoom })
  return next
}

export function dragDeltaToViewDelta(dx: number, dy: number, view: Dimensions & Pick<View, 'lat' | 'mode'>) {
  const flat = view.mode === 'raster-flat'
  const rate = flat ? 1 / mapScale(view) : 1 / (sphereRadius(view) * rad)
  // Longitude circles shrink towards the poles. Match the local scale at the front of the sphere.
  const horizontalRate = flat ? rate : rate / Math.max(0.15, Math.cos(view.lat * rad))
  return { lon: -dx * horizontalRate, lat: dy * rate }
}

// Coastline clipping at the horizon and antimeridian uses the same spherical camera as the nodes.
const geography = {
  type: 'MultiPolygon' as const,
  coordinates: worldPolygons.map((ring) => [
    Array.from({ length: ring.length / 2 }, (_, i) => [ring[i * 2] / 10, ring[i * 2 + 1] / 10]),
  ]),
}
const gridLines = geoGraticule().step([30, 15])()
const worldDotVectors: Vector[] = Array.from({ length: worldDots.length / 2 }, (_, i) =>
  unit(worldDots[i * 2], worldDots[i * 2 + 1]),
)
const surfaces = new WeakMap<HTMLCanvasElement, { key: string; canvas: HTMLCanvasElement }>()
function drawEarth(
  ctx: CanvasRenderingContext2D,
  view: View,
  cx: number,
  cy: number,
  radius: number,
  sinLon: number,
  cosLon: number,
  sinLat: number,
  cosLat: number,
  texture?: ImageData,
) {
  const { width, height, mode, light } = view
  const flat = mode === 'raster-flat',
    raster = mode === 'raster-globe',
    atmosphere = mode === 'nebula-globe',
    moving = Boolean(view.interactive)
  const key = [
    Boolean(texture),
    moving ? 1 : 0,
    Math.round(width),
    Math.round(height),
    ctx.canvas.width,
    ctx.canvas.height,
    mode,
    light,
    view.lon.toFixed(2),
    view.lat.toFixed(2),
    Math.round(cx),
    Math.round(cy),
    view.zoom.toFixed(3),
  ].join('/')
  let cache = surfaces.get(ctx.canvas)
  if (!cache || key !== cache.key) {
    const surface = cache?.canvas ?? document.createElement('canvas')
    if (surface.width !== ctx.canvas.width || surface.height !== ctx.canvas.height) {
      surface.width = ctx.canvas.width
      surface.height = ctx.canvas.height
    }
    const g = surface.getContext('2d')!
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, surface.width, surface.height)
    g.scale(surface.width / width, surface.height / height)
    const projection = flat
      ? geoEquirectangular()
          .rotate([-view.lon, 0])
          .scale(mapScale(view) / rad)
          .translate([cx, cy + view.lat * mapScale(view)])
      : geoOrthographic().rotate([-view.lon, -view.lat]).scale(radius).translate([cx, cy])
    const path = geoPath(projection.precision(moving ? 1.2 : 0.45), g)
    if (!flat) {
      const halo = g.createRadialGradient(cx, cy, radius * 0.98, cx, cy, radius * 1.16)
      halo.addColorStop(0, raster || atmosphere ? '#67e8f9dd' : '#74deffc0')
      halo.addColorStop(0.16, raster || atmosphere ? '#38bdf874' : '#2bbafa60')
      halo.addColorStop(0.5, '#359bd21d')
      halo.addColorStop(1, '#219ced00')
      g.fillStyle = halo
      disc(g, cx, cy, radius * 1.16)
      const ocean = g.createRadialGradient(cx - radius * 0.46, cy - radius * 0.54, 0, cx, cy, radius * 1.05)
      if (raster) {
        ocean.addColorStop(0, light ? '#d4ecf7' : '#09172a')
        ocean.addColorStop(1, light ? '#9ecbe0' : '#050d1a')
      } else {
        ocean.addColorStop(0, light ? '#b4e6f1' : atmosphere ? '#3589ac' : '#538fae')
        ocean.addColorStop(0.48, light ? '#80b6d0' : '#20557b')
        ocean.addColorStop(0.82, light ? '#4883a6' : '#122f51')
        ocean.addColorStop(0.96, light ? '#619ab9' : '#1b5274')
        ocean.addColorStop(1, '#9cefff')
      }
      g.fillStyle = ocean
      disc(g, cx, cy, radius)
    }
    const land = g.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius)
    if (flat) {
      land.addColorStop(0, light ? '#b5cdd3' : '#486073')
      land.addColorStop(1, light ? '#91acba' : '#2c465b')
    } else if (raster) {
      land.addColorStop(0, light ? '#48829b' : '#194863')
      land.addColorStop(1, light ? '#2d5e76' : '#103149')
    } else {
      land.addColorStop(0, atmosphere ? '#9bc9a1' : '#b8e8ed')
      land.addColorStop(0.42, atmosphere ? '#5d9f8d' : '#74b4c7')
      land.addColorStop(0.73, atmosphere ? '#315f65' : '#427d9b')
      land.addColorStop(1, '#1d4057')
    }
    g.fillStyle = land
    g.strokeStyle = flat ? (light ? '#7291a0' : '#85adbe') : '#b7edf1bd'
    g.lineWidth = flat ? 0.65 : 0.85
    g.beginPath()
    path(geography)
    g.fill()
    if (texture && (atmosphere || mode === 'liquid-globe')) {
      g.save()
      if (!atmosphere) {
        g.clip()
        g.globalCompositeOperation = 'soft-light'
        g.globalAlpha = 0.55
      } else g.globalAlpha = 0.9
      g.drawImage(
        shadedEarth(texture, view.lon, view.lat, radius * 2, view.dpr, moving),
        cx - radius,
        cy - radius,
        radius * 2,
        radius * 2,
      )
      g.restore()
    }
    if (atmosphere) {
      g.strokeStyle = light ? '#1c425c80' : '#d9f9ef99'
      g.lineWidth = 0.95
    } else if (raster) {
      g.strokeStyle = light ? '#16425b' : '#67e8f9cc'
      g.lineWidth = 1.05
    }
    g.stroke()
    g.strokeStyle = light ? '#2c536624' : raster ? '#7dd3fc33' : '#b4dfee26'
    g.lineWidth = 0.55
    g.beginPath()
    path(gridLines)
    g.stroke()
    if (raster && view.zoom < 1.35) {
      g.fillStyle = light ? '#0c3b52' : '#8efaff'
      const dotRadius = 1.25
      if (light) {
        g.strokeStyle = '#e0f7ff'
        g.lineWidth = 0.55
      }
      g.beginPath()
      for (let i = 0; i < worldDotVectors.length; i++) {
        const v = worldDotVectors[i]
        const forward = v[2] * cosLon + v[0] * sinLon
        if (v[1] * sinLat + forward * cosLat <= 0) continue
        const px = cx + radius * (v[0] * cosLon - v[2] * sinLon)
        const py = cy - radius * (v[1] * cosLat - forward * sinLat)
        g.moveTo(px + dotRadius, py)
        g.arc(px, py, dotRadius, 0, tau)
      }
      g.fill()
      if (light) g.stroke()
    }
    if (raster) {
      g.save()
      g.beginPath()
      g.arc(cx, cy, radius, 0, tau)
      g.clip()
      g.fillStyle = light ? '#16384d14' : '#020a1622'
      for (let y = Math.max(0, cy - radius); y < Math.min(height, cy + radius); y += 3.5)
        g.fillRect(cx - radius, y, radius * 2, 0.8)
      g.restore()
    }
    if (!flat) {
      if (!raster) {
        const shade = g.createLinearGradient(cx - radius, cy - radius * 0.3, cx + radius * 0.8, cy + radius * 0.6)
        shade.addColorStop(0, '#daf7ff16')
        if (atmosphere) {
          shade.addColorStop(0.62, '#06152c00')
          shade.addColorStop(0.86, '#05132652')
          shade.addColorStop(1, '#04102078')
        } else {
          shade.addColorStop(0.53, '#071f3e00')
          shade.addColorStop(0.9, '#071e3f40')
          shade.addColorStop(1, '#04183090')
        }
        g.fillStyle = shade
        disc(g, cx, cy, radius)
      }
      const rim = g.createRadialGradient(cx, cy, radius * 0.91, cx, cy, radius)
      rim.addColorStop(0, '#a9edff00')
      rim.addColorStop(0.76, '#60dae321')
      rim.addColorStop(1, raster || atmosphere ? (light ? '#38bdf899' : '#67e8f9c4') : '#b0f7ffc4')
      g.fillStyle = rim
      disc(g, cx, cy, radius)
      g.strokeStyle = raster || atmosphere ? (light ? '#38bdf8' : '#67e8f9') : '#b3f4ff'
      g.lineWidth = 1.25
      g.beginPath()
      g.arc(cx, cy, radius, 0, tau)
      g.stroke()
      if (mode === 'liquid-globe') {
        g.strokeStyle = '#edffffa1'
        g.lineWidth = 1.7
        g.beginPath()
        g.arc(cx, cy, radius - 4, 3.58, 4.65)
        g.stroke()
      }
    } else if (view.zoom < 1.35) {
      g.font = '600 9px "JetBrains Mono Variable", "Inter Variable", monospace'
      g.textAlign = 'center'
      g.fillStyle = light ? '#466171' : '#9ab4c4'
      for (const [name, lng, lat] of [
        ['NORTH AMERICA', -104, 46],
        ['SOUTH AMERICA', -61, -18],
        ['EURASIA', 72, 53],
        ['AFRICA', 21, 4],
        ['AUSTRALIA', 134, -26],
      ] as const) {
        const [x, y] = projection([lng, lat])!
        g.fillText(name, Math.round(x), Math.round(y))
      }
    }
    cache = { key, canvas: surface }
    surfaces.set(ctx.canvas, cache)
  }
  ctx.drawImage(cache.canvas, 0, 0, width, height)
}

const waypointRadius = 3.6
const cityRadius = 1.4
const cityFont = '500 9.5px "Inter Variable", sans-serif'
const waypointFont = '550 9.5px "Inter Variable", "PingFang SC", sans-serif'
const popFont = '750 11px "JetBrains Mono Variable", monospace'
const popCityFont = '550 10.5px "Inter Variable", "PingFang SC", sans-serif'
const pillFont = '600 10.5px "JetBrains Mono Variable", "Inter Variable", monospace'

function drawTag(ctx: CanvasRenderingContext2D, box: LabelBox, fill: string, border: string, radius = 5) {
  ctx.fillStyle = fill
  ctx.strokeStyle = border
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(box.x, box.y, box.width, box.height, radius)
  ctx.fill()
  ctx.stroke()
}

export function renderGlobe(ctx: CanvasRenderingContext2D, data: GlobeData, view: View): GlobeHits {
  const { width, height, light, mode, time, motion, zoom } = view
  const flat = mode === 'raster-flat'
  const nebula = mode === 'nebula-globe'
  const cx = width * 0.5
  const cy = height * (flat ? 0.5 : 0.49)
  const radius = sphereRadius(view)
  const sinLon = Math.sin(view.lon * rad),
    cosLon = Math.cos(view.lon * rad)
  const sinLat = Math.sin(view.lat * rad),
    cosLat = Math.cos(view.lat * rad)
  const timePhase = motion ? time / 1000 : 0
  const project = ([x, y, z]: Vector): Point => {
    const horizontal = x * cosLon - z * sinLon
    const forward = z * cosLon + x * sinLon
    return {
      x: cx + radius * horizontal,
      y: cy - radius * (y * cosLat - forward * sinLat),
      z: y * sinLat + forward * cosLat,
    }
  }
  const flatScale = mapScale(view)
  const span = flatScale * 360
  const flatPoint = (lat: number, lng: number): Point => ({
    x: cx + (((((lng - view.lon + 540) % 360) + 360) % 360) - 180) * flatScale,
    y: cy - (lat - view.lat) * flatScale,
    z: 1,
  })
  const screenPoint = (lat: number, lng: number) => flat ? flatPoint(lat, lng) : project(unit(lat, lng))
  const geoPoint = ({ lat, lng }: Geo) => screenPoint(lat, lng)
  const bounds = (p: Point, margin = 0) =>
    p.x >= margin && p.x <= width - margin && p.y >= margin && p.y <= height - margin
  const topSafe = view.topSafe ?? 62
  const bottomSafe = view.bottomSafe ?? 44
  const safe = { x: 6, y: topSafe, width: width - 12, height: height - topSafe - bottomSafe }
  const contrast = light ? '#ffffff' : '#040d1a'
  const tagFill = light ? '#ffffff' : '#0b1829'
  const tagBorder = light ? '#64748b80' : '#7dd3fc66'
  const tagInk = light ? '#0f172a' : '#f8fafc'
  const passiveInk = light ? '#3e555f' : '#b4c5d0'

  const routes = data.links.flatMap((link) => {
    if (!link.sourceGeo || !link.targetGeo) return []
    const sourceId = String(link.source.id)
    const targetId = String(link.target.id)
    const hovered = view.hover === link.key
    const focused = view.focus === sourceId || view.focus === targetId
    if (view.focus && !focused && !hovered) return []
    const tone = latencyColor(link.probe.latest, link.probe.loss)
    return [{
      link, sourceId, targetId, hovered, focused, tone,
      source: link.sourceGeo, target: link.targetGeo,
      trace: data.routes?.get(link.key),
      color: (light ? darkTones : tones)[tone],
    }]
  })
  // The hovered route is painted above the network and is the sole source of transit waypoints.
  routes.sort((a, b) => Number(a.hovered) - Number(b.hovered))
  const seenCities = new Set<string>()
  const labelled: LabelBox[] = []
  const waypoints = routes.flatMap(({ hovered, focused, trace }) => {
    if (!(view.hover ? hovered : focused) || !trace) return []
    return trace.hops.flatMap((hop) => {
      if (hop.isEndpoint || seenCities.has(hop.city)) return []
      const point = screenPoint(hop.lat, hop.lng)
      if (point.z <= 0.04 || !bounds(point, waypointRadius)) return []
      const dot = dotBox(point, waypointRadius)
      if (!clearSpace(dot, labelled, 0)) return []
      seenCities.add(hop.city)
      labelled.push(dot)
      return [{ hop, point, box: undefined as LabelBox | undefined }]
    })
  })

  const beaconLocations: PositionedBeacon[] = data.beacons.flatMap((beam) => {
    const p = geoPoint(beam.geo)
    return p.z > 0.055 && bounds(p) ? [{ ...p, beam }] : []
  })
  beaconLocations.sort((a, b) => Number(view.focus === String(b.beam.node.id)) - Number(view.focus === String(a.beam.node.id)))
  const separation = Math.max(20, 24 - (zoom - 1) * 2)
  const occupied = waypoints.map(({ point }) => point)
  for (const p of beaconLocations) {
    const base = { ...p }
    const active = view.focus === String(p.beam.node.id)
    const spacing = active ? Math.max(25, separation) : separation
    // Use the nearest free position around co-located POPs, including at the viewport edges.
    let best = { x: Math.max(6, Math.min(width - 6, base.x)), y: Math.max(6, Math.min(height - 6, base.y)) }
    let clearance = 0
    for (let step = 0; step <= 80; step++) {
      if (bounds(p, 6)) {
        const nearest = occupied.reduce((distance, q) => Math.min(distance, Math.hypot(q.x - p.x, q.y - p.y)), Infinity)
        if (nearest > clearance) {
          best = { x: p.x, y: p.y }
          clearance = nearest
        }
        if (nearest >= spacing) break
      }
      const angle = step * 2.39996
      const offset = spacing * Math.sqrt(1 + step / 4)
      p.x = base.x + Math.cos(angle) * offset
      p.y = base.y + Math.sin(angle) * offset
    }
    Object.assign(p, best)
    occupied.push(p)
    labelled.push(dotBox(p, active ? 15 : 10))
  }
  const positioned = new Map(beaconLocations.map((p) => [String(p.beam.node.id), p]))
  const arcHits: ArcHit[] = []
  const arcs = routes.map((route) => {
    const { link, source, target, sourceId, targetId, trace } = route
    const start = geoPoint(source), end = geoPoint(target)
    const from = positioned.get(sourceId) ?? start
    const to = positioned.get(targetId) ?? end
    const detour = flat && trace && trace.hops.length > 2
    const points = flat
      ? detour
        ? flatDetourPath(from, to, trace.hops, flatPoint, cx, span)
        : flatArc(from, to, cx, span)
      : arcVectors(source, target).map((vector, index, vectors) => {
          const p = project(vector)
          if (p.z < 0 && Math.hypot(p.x - cx, p.y - cy) <= radius + 1) return null
          const t = index / (vectors.length - 1)
          p.x += (from.x - start.x) * (1 - t) + (to.x - end.x) * t
          p.y += (from.y - start.y) * (1 - t) + (to.y - end.y) * t
          return p
        })
    arcHits.push({ points, link })
    return { ...route, points, detour }
  })

  // Reserve every marker before placing text, then lay out labels in priority order.
  const shownCities = new Set<string>()
  const popTags = beaconLocations.flatMap((p) => {
    const active = view.focus === String(p.beam.node.id)
    const asn = active && view.showAsn ? p.beam.asn : ''
    const height = asn ? 30 : 19
    const pop = p.beam.pop
    ctx.font = popFont
    const popWidth = Math.ceil(ctx.measureText(pop).width)
    const asnWidth = ctx.measureText(asn).width
    const city = cityNameEn(p.beam.geo.city.split(',')[0])
    const canShowCity = city && city !== 'Custom' && !shownCities.has(city) && (width >= 500 || zoom >= 1.35 || active)
    ctx.font = popCityFont
    for (const name of canShowCity ? [city, ''] : ['']) {
      const textWidth = popWidth + (name ? 8 + ctx.measureText(name).width : 0)
      const width = Math.ceil(Math.max(textWidth, asnWidth)) + 14
      if (name && width > Math.min(160, safe.width * 0.36)) continue
      const candidates = popCandidates(p, width, height, p.x >= cx)
      const box = placeLabel({ width, height }, name ? candidates.slice(0, 6) : candidates, safe, labelled)
      if (!box) continue
      p.label = box
      if (name) shownCities.add(name)
      return [{ point: p, pop, popWidth, name, box, asn, active }]
    }
    return []
  })

  ctx.font = waypointFont
  const waypointTags = waypoints.flatMap((waypoint) => {
    const { point, hop } = waypoint
    const text = `via ${cityNameEn(hop.city)}`
    const width = Math.ceil(ctx.measureText(text).width) + 10
    const box = placeLabel({ width, height: 16 }, waypointCandidates(point, width, 16), safe, labelled)
    waypoint.box = box
    return box ? [{ text, point, box }] : []
  })

  ctx.font = pillFont
  const pills: { text: string; box: LabelBox; color: string }[] = []
  for (const { link, points, hovered, focused, color } of arcs) {
    if (view.hover ? !hovered : !view.detailed && !view.focus && pills.length >= 5) continue
    const visible = points.flatMap((point, index) => {
      if (!point || !bounds(point, 4)) return []
      const previous = points[index - 1] ?? point, next = points[index + 1] ?? point
      const dx = next.x - previous.x, dy = next.y - previous.y
      const length = Math.hypot(dx, dy)
      return [{ point, normal: length ? { x: -dy / length, y: dx / length } : { x: 0, y: 1 } }]
    })
    const latency = latencyText(link.probe.latest)
    const asns = view.showAsn && (hovered || focused) && link.sourceAsn && link.targetAsn
      ? `${link.sourceAsn}${link.reverse ? '⇄' : '→'}${link.targetAsn} · ${latency}`
      : undefined
    const offsets = [0, -18, 18, -32, 32]
    for (const text of asns ? [asns, latency] : [latency]) {
      const width = Math.ceil(ctx.measureText(text).width) + 14
      if (asns === text && width > Math.min(180, safe.width * 0.48)) continue
      const candidates = arcLabelCandidates(visible, width, 20, offsets)
      if (text === latency && (hovered || focused)) {
        candidates.push(...arcLabelCandidates(visible, width, 20, [-48, 48, -66, 66]))
      }
      const box = placeLabel({ width, height: 20 }, candidates, safe, labelled)
      if (!box) continue
      pills.push({ text, box, color })
      break
    }
  }

  const leaders = [...waypointTags, ...popTags].map(({ point, box }) => [point, {
    x: Math.max(box.x, Math.min(point.x, box.x + box.width)),
    y: Math.max(box.y, Math.min(point.y, box.y + box.height)),
  }] as const)
  ctx.font = cityFont
  const cities = zoom < 1.35 ? [] : worldCities.flatMap(([name, lat, lng]) => {
    const point = screenPoint(lat, lng)
    const dot = dotBox(point, cityRadius)
    if (point.z <= 0.04 || !bounds(point, 5) || !clearSpace(dot, labelled)) return []
    const width = Math.ceil(ctx.measureText(name).width) + 4
    const height = 13
    // Keep the name next to its dot even at the edges.
    const candidates = [0, -9, 9].flatMap((offset) => [
      { x: point.x + 8, y: point.y - height / 2 + offset },
      { x: point.x - width - 8, y: point.y - height / 2 + offset },
    ]).filter(({ x, y }) =>
      x >= safe.x && x + width <= safe.x + safe.width && y >= safe.y && y + height <= safe.y + safe.height,
    )
    const box = placeLabel({ width, height }, candidates, safe, labelled, (box) =>
      arcs.every(({ points, hovered }) => clearsRoute(box, points, hovered ? 8 : 5)) &&
      leaders.every((line) => clearsRoute(box, line, 2)))
    labelled.push(dot)
    return [{ name, point, box }]
  })

  ctx.clearRect(0, 0, width, height)
  drawEarth(ctx, view, cx, cy, radius, sinLon, cosLon, sinLat, cosLat, data.texture)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (const [index, { link, points, hovered, tone, color, detour }] of arcs.entries()) {
    const alpha = hovered ? 1 : view.hover ? 0.24 : view.detailed ? 0.94 : 0.86
    const arcWidth = hovered ? 3.2 : detour ? 2.1 : 1.9
    if (tone === 'red') ctx.setLineDash([4, 4])
    ctx.strokeStyle = light ? '#ffffffd8' : '#040d1acc'
    ctx.globalAlpha = alpha * 0.72
    ctx.lineWidth = arcWidth + 2
    stroke(ctx, points)
    ctx.strokeStyle = color
    ctx.globalAlpha = alpha
    ctx.lineWidth = arcWidth
    if (hovered) {
      ctx.shadowColor = color
      ctx.shadowBlur = 9
    }
    stroke(ctx, points)
    ctx.shadowBlur = 0
    ctx.setLineDash([])
    if (link.probe.latest === null) continue
    const step = Math.floor(((timePhase * 0.19 + index * 0.173) % 1) * points.length)
    const packets = [points[step], hovered && link.reverse?.latest != null ? points[points.length - 1 - step] : null]
    ctx.globalAlpha = view.hover && !hovered ? 0.3 : 1
    for (const packet of packets) {
      if (!packet) continue
      ctx.fillStyle = contrast
      disc(ctx, packet.x, packet.y, hovered ? 4.8 : 3.5)
      ctx.fillStyle = color
      disc(ctx, packet.x, packet.y, hovered ? 3.4 : 2.3)
    }
  }

  ctx.font = cityFont
  ctx.lineWidth = 1.6
  ctx.strokeStyle = light ? '#f0f8fcc0' : '#08131fc0'
  ctx.fillStyle = passiveInk
  for (const { name, point, box } of cities) {
    ctx.globalAlpha = 0.62
    disc(ctx, point.x, point.y, cityRadius)
    if (!box) continue
    ctx.globalAlpha = 1
    const baseline = box.y + box.height / 2
    ctx.strokeText(name, box.x + 2, baseline)
    ctx.fillText(name, box.x + 2, baseline)
  }

  // Draw leaders below the markers and tags, so they never strike through text.
  ctx.globalAlpha = 0.7
  ctx.strokeStyle = light ? '#334155' : '#94a3b8'
  ctx.lineWidth = 1
  ctx.beginPath()
  for (const [start, end] of leaders) {
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(end.x, end.y)
  }
  ctx.stroke()

  ctx.globalAlpha = 1
  for (const { point: { x, y } } of waypoints) {
    ctx.fillStyle = light ? '#f1f5f9e6' : '#142536e6'
    ctx.strokeStyle = passiveInk
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.moveTo(x, y - waypointRadius)
    ctx.lineTo(x + waypointRadius, y)
    ctx.lineTo(x, y + waypointRadius)
    ctx.lineTo(x - waypointRadius, y)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
  ctx.font = waypointFont
  for (const { text, box } of waypointTags) {
    drawTag(ctx, box, light ? '#f0f5f8d9' : '#142536d9', light ? '#64748b38' : '#94a3b84d')
    ctx.fillStyle = passiveInk
    ctx.fillText(text, box.x + 5, box.y + box.height / 2)
  }

  for (const [index, { x, y, beam }] of beaconLocations.entries()) {
    const active = view.focus === String(beam.node.id)
    const color = active ? (light ? '#0369a1' : '#38e0ff') : beam.node.online
      ? light ? '#047857' : '#22f3a8'
      : light ? '#be123c' : '#ff5a79'
    ctx.fillStyle = color
    ctx.globalAlpha = active ? 0.36 : 0.28
    disc(ctx, x, y, active ? 15 : 10)
    ctx.globalAlpha = 1
    ctx.fillStyle = contrast
    disc(ctx, x, y, active ? 9.3 : 7.4)
    ctx.fillStyle = color
    disc(ctx, x, y, active ? 8 : 6.2)
    ctx.strokeStyle = color
    ctx.globalAlpha = active ? 0.85 : 0.65
    ctx.lineWidth = active ? 1.5 : 1.1
    ctx.beginPath()
    ctx.arc(x, y, active ? 11.5 : 9.2, 0, tau)
    ctx.stroke()
    if (motion && (nebula || active)) {
      const phase = (timePhase * 0.65 + index * 0.2) % 1
      ctx.globalAlpha = (1 - phase) * 0.55
      ctx.beginPath()
      ctx.arc(x, y, (active ? 12 : 9.6) + (active ? 3 : 2.5) * phase, 0, tau)
      ctx.stroke()
    }
  }
  ctx.globalAlpha = 1
  for (const { pop, popWidth, name, box, asn, active } of popTags) {
    drawTag(ctx, box, tagFill, active ? (light ? '#0369a1' : '#38e0ff') : tagBorder, 7)
    ctx.font = popFont
    ctx.fillStyle = tagInk
    ctx.fillText(pop, box.x + 7, box.y + 9.5)
    if (name) {
      ctx.font = popCityFont
      ctx.fillStyle = passiveInk
      ctx.fillText(name, box.x + 15 + popWidth, box.y + 9.5)
    }
    if (asn) {
      ctx.font = '600 9.5px "JetBrains Mono Variable", monospace'
      ctx.fillStyle = light ? '#334155' : '#cbd5e1'
      ctx.fillText(asn, box.x + 7, box.y + 21)
    }
  }
  ctx.font = pillFont
  for (const { text, box, color } of pills) {
    drawTag(ctx, box, tagFill, color, 8)
    ctx.fillStyle = color
    ctx.fillText(text, box.x + 7, box.y + box.height / 2)
  }
  ctx.textBaseline = 'alphabetic'

  const endpoints = [
    ...waypoints.map(({ point: { x, y }, box }) => ({ x, y, box, radius: waypointRadius })),
    ...cities.map(({ point: { x, y }, box }) => ({ x, y, box, radius: cityRadius })),
  ]
  return { beacons: beaconLocations, endpoints, arcs: arcHits }
}

const inside = (x: number, y: number, box?: LabelBox) =>
  box && x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height

export function hitEndpoint(x: number, y: number, endpoints: GlobeHits['endpoints']) {
  return endpoints.some((p) => inside(x, y, p.box) || Math.hypot(x - p.x, y - p.y) <= Math.max(12, p.radius + 7))
}

export function hitGlobe(x: number, y: number, hits: GlobeHits) {
  let nearest: PositionedBeacon | undefined
  let distance = 15
  for (const beacon of hits.beacons) {
    if (inside(x, y, beacon.label)) return { x, y, beacon: beacon.beam }
    const candidate = Math.hypot(x - beacon.x, y - beacon.y)
    if (candidate >= distance) continue
    nearest = beacon
    distance = candidate
  }
  if (nearest) return { x, y, beacon: nearest.beam }
  if (hitEndpoint(x, y, hits.endpoints)) return
  const arc = hitArc(x, y, hits.arcs)
  if (arc) return { x, y, arc }
}

function flatDetourPath(
  from: Point,
  to: Point,
  hops: RouteHop[],
  project: (lat: number, lng: number) => Point,
  center: number,
  span: number,
) {
  const anchors: Point[] = hops.map((hop, i) =>
    i === 0 ? from : i === hops.length - 1 ? to : project(hop.lat, hop.lng),
  )
  const result: (Point | null)[] = []
  for (let s = 0; s < anchors.length - 1; s++) {
    const seg = flatArc(anchors[s], anchors[s + 1], center, span, 14, 0.16)
    if (s > 0 && seg.length > 1) seg.shift()
    result.push(...seg)
  }
  return result
}

function flatArc(from: Point, to: Point, center: number, span: number, minSteps = 36, curvature = 0.29) {
  const dx = to.x - from.x
  const wrap = Math.abs(dx) > span / 2
  const unwrapped = wrap ? dx - Math.sign(dx) * span : dx
  const distance = Math.hypot(unwrapped, to.y - from.y)
  const steps = Math.max(minSteps, Math.ceil(distance / 14))
  const bend = Math.min(87, distance * curvature + 6)
  const points: (Point | null)[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const distance = unwrapped * t
    const x = from.x + distance
    const boundary = center + (Math.sign(unwrapped) * span) / 2
    const passed = (x: number) => Math.sign(unwrapped) * (x - boundary) > 0
    const crosses = wrap && passed(x) && i < steps
    if (wrap && i > 0 && passed(x) && !passed(from.x + (unwrapped * (i - 1)) / steps)) points.push(null)
    points.push({
      x: i === steps ? to.x : x + (crosses ? Math.sign(dx) * span : 0),
      y: from.y + (to.y - from.y) * t - 4 * t * (1 - t) * bend,
      z: 1,
    })
  }
  return points
}

export function hitArc(x: number, y: number, arcs: ArcHit[]) {
  let best: MeshLink | undefined
  let minimum = 11
  for (const { points, link } of arcs) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i]
      if (!a || !b) continue
      const dx = b.x - a.x,
        dy = b.y - a.y
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      const distance = Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy))
      if (distance < minimum) {
        minimum = distance
        best = link
      }
    }
  }
  return best
}
