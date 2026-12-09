import { geoEquirectangular, geoGraticule, geoOrthographic, geoPath } from 'd3-geo'
import { shadedEarth } from './earth-relief'
import { worldPolygons } from '../data/worldPolygons'
import { worldDots } from '../data/worldDots'
import { cityNameEn, greatCircle, unit, type Vector } from './geo'
import { arcLabelCandidates, clearSpace, dotBox, placeLabel, waypointCandidates, type LabelBox } from './globe-labels'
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
  hover?: string
  pair?: string
  peer?: string
  motion: boolean
  showAsn: boolean
  interactive?: boolean
  topSafe?: number
  bottomSafe?: number
}

const rad = Math.PI / 180
const tau = Math.PI * 2
const tones: Record<string, string> = {
  green: '#5ee0b1',
  cyan: '#7dd3fc',
  amber: '#f5ba62',
  rose: '#f59ab6',
  red: '#fb7185',
}
const lightTones: Record<string, string> = {
  green: '#047857',
  cyan: '#0369a1',
  amber: '#b45309',
  rose: '#be123c',
  red: '#dc2626',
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
    const height = 1 + Math.sin(t * Math.PI) * Math.min(0.28, 0.06 + angle * 0.11)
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
      g.save()
      g.translate(cx, cy + radius * 0.94)
      g.scale(1, 0.19)
      const shadow = g.createRadialGradient(0, 0, 0, 0, 0, radius * 1.08)
      shadow.addColorStop(0, light ? '#24486948' : '#030812b0')
      shadow.addColorStop(0.65, light ? '#24486921' : '#03081255')
      shadow.addColorStop(1, '#00000000')
      g.fillStyle = shadow
      disc(g, 0, 0, radius * 1.08)
      g.restore()
    }
    const ocean = flat
      ? g.createLinearGradient(0, 0, width, height)
      : g.createRadialGradient(cx - radius * 0.4, cy - radius * 0.48, 0, cx, cy, radius)
    ocean.addColorStop(0, light ? (flat ? '#edf6fcb0' : '#e8f3fc') : (flat ? '#11224391' : '#1b3457'))
    ocean.addColorStop(1, light ? (flat ? '#cadbf29c' : '#adc9e3') : (flat ? '#0912218c' : '#091426'))
    g.fillStyle = ocean
    if (flat) g.fillRect(0, 0, width, height)
    else disc(g, cx, cy, radius)

    const land = g.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius)
    land.addColorStop(0, light ? '#9bbbd0' : '#355979')
    land.addColorStop(1, light ? '#7c9ab8' : '#243b59')
    g.fillStyle = land
    g.beginPath()
    path(geography)
    g.fill()
    if (texture && (atmosphere || mode === 'liquid-globe')) {
      g.save()
      if (!atmosphere) {
        g.clip()
        g.globalCompositeOperation = 'soft-light'
        g.globalAlpha = 0.28
      } else g.globalAlpha = 1
      g.drawImage(
        shadedEarth(texture, view.lon, view.lat, radius * 2, view.dpr, moving),
        cx - radius,
        cy - radius,
        radius * 2,
        radius * 2,
      )
      g.restore()
    }
    g.strokeStyle = atmosphere && texture
      ? (light ? '#18364d80' : '#b9d1e073')
      : (light ? '#556f87' : '#456687')
    g.lineWidth = flat ? 0.65 : 0.8
    g.stroke()
    g.strokeStyle = light ? '#253e592b' : '#aec9e126'
    g.lineWidth = 0.55
    g.beginPath()
    path(gridLines)
    g.stroke()
    if (raster && view.zoom < 1.35) {
      g.fillStyle = light ? '#213d5940' : '#aec9e138'
      const dotRadius = 0.7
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
    }
    if (!flat) {
      if (!atmosphere || !texture) {
        const shade = g.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius)
        shade.addColorStop(0, '#ffffff14')
        shade.addColorStop(0.52, '#0f172a00')
        shade.addColorStop(1, light ? '#0f172a22' : '#05081060')
        g.fillStyle = shade
        disc(g, cx, cy, radius)
      }
      g.strokeStyle = light ? 'rgba(15, 23, 42, 0.16)' : '#92acc54d'
      g.lineWidth = 1
      g.beginPath()
      g.arc(cx, cy, radius, 0, tau)
      g.stroke()
      const rim = g.createRadialGradient(cx, cy, radius * 0.9, cx, cy, radius)
      rim.addColorStop(0, '#ffffff00')
      rim.addColorStop(0.86, light ? '#ffffff30' : '#ffffff0d')
      rim.addColorStop(1, light ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.22)')
      g.fillStyle = rim
      disc(g, cx, cy, radius)
    }
    cache = { key, canvas: surface }
    surfaces.set(ctx.canvas, cache)
  }
  ctx.drawImage(cache.canvas, 0, 0, width, height)
}

const waypointRadius = 3.6
const waypointFont = '600 12px "Inter Variable", "PingFang SC", "Microsoft YaHei", sans-serif'
const pillFont = '700 12px "JetBrains Mono Variable", "Inter Variable", monospace'

function drawTag(ctx: CanvasRenderingContext2D, box: LabelBox, fill: string, border: string, radius = 5) {
  ctx.fillStyle = fill
  ctx.strokeStyle = border
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(box.x, box.y, box.width, box.height, radius)
  ctx.fill()
  ctx.stroke()
}

function drawBeacon(
  ctx: CanvasRenderingContext2D,
  { x, y, z, beam }: PositionedBeacon,
  active: boolean,
  peer: boolean,
  light: boolean,
  time?: number,
) {
  const color = active ? (light ? '#0284a8' : '#63e6ff')
    : beam.node.online ? (light ? '#00845d' : '#47e8aa') : (light ? '#d74660' : '#ff7189')
  const radius = active ? 22 : peer ? 17 : 14
  const core = active ? 4.5 : peer ? 3.5 : 3
  const halo = ctx.createRadialGradient(x, y, 0, x, y, radius)
  halo.addColorStop(0, color)
  halo.addColorStop(0.24, color + (light ? '85' : 'b0'))
  halo.addColorStop(0.56, color + (light ? '36' : '4d'))
  halo.addColorStop(1, color + '00')
  ctx.fillStyle = halo
  const depth = Math.max(0, Math.min(1, (z - 0.08) / (0.25 - 0.08)))
  ctx.globalAlpha = 0.65 + 0.35 * depth * depth * (3 - 2 * depth)
  disc(ctx, x, y, radius)

  ctx.strokeStyle = color
  ctx.lineWidth = active ? 1.4 : 0.9
  if (active) {
    ctx.globalAlpha = 0.9
    ctx.beginPath()
    ctx.arc(x, y, 10, 0, tau)
    ctx.stroke()
  }
  if (time !== undefined) {
    const phase = (time * 0.45) % 1
    ctx.globalAlpha = (1 - phase) * 0.36
    ctx.beginPath()
    ctx.arc(x, y, (active ? 11 : 6) + phase * 5, 0, tau)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  ctx.fillStyle = color
  disc(ctx, x, y, core + 1.3)
  ctx.fillStyle = beam.node.online || active ? '#edfff8' : '#fff0f1'
  disc(ctx, x, y, core)
}

export function renderGlobe(ctx: CanvasRenderingContext2D, data: GlobeData, view: View): GlobeHits {
  const { width, height, light, mode, time, motion, zoom } = view
  const flat = mode === 'raster-flat'
  const cx = width * 0.5
  const cy = height * (flat ? 0.5 : 0.49)
  const radius = sphereRadius(view)
  const beaconLimit = Math.min(radius * 0.98, Math.max(8, radius - 6))
  const fitDisk = (x: number, y: number, limit: number) => {
    const distance = Math.hypot(x - cx, y - cy)
    if (distance <= limit) return { x, y }
    return { x: cx + (x - cx) * limit / distance, y: cy + (y - cy) * limit / distance }
  }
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
  const tagFill = light ? '#ffffffec' : '#101829eb'
  const tagBorder = light ? '#526c8d75' : '#c1d9ff65'
  const passiveInk = light ? '#33475b' : '#b4c5d0'

  const routes = (view.focus ? data.links : []).flatMap((link) => {
    if (!link.sourceGeo || !link.targetGeo) return []
    const sourceId = String(link.source.id)
    const targetId = String(link.target.id)
    if (view.focus !== sourceId && view.focus !== targetId) return []
    const tone = latencyColor(link.probe.latest, link.probe.loss)
    return [{
      link, sourceId, targetId, tone,
      source: link.sourceGeo, target: link.targetGeo,
      trace: data.routes?.get(link.key),
      color: (light ? lightTones : tones)[tone],
    }]
  })
  const activeRoute = [view.hover, view.pair].find((key) => key && routes.some(({ link }) => link.key === key))
  const pairedRoute = routes.find(({ link }) => link.key === view.pair)
  const activeEndpoints = new Set([view.focus, view.peer, pairedRoute?.sourceId, pairedRoute?.targetId])
  const peers = new Set(routes.flatMap(({ sourceId, targetId }) => [sourceId, targetId]))
  routes.sort((a, b) => Number(a.link.key === activeRoute) - Number(b.link.key === activeRoute))
  const seenCities = new Set<string>()
  const labelled: LabelBox[] = []
  const waypoints = routes.flatMap(({ link, trace }) => {
    if (link.key !== activeRoute || !trace) return []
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
    return (flat || p.z > 0.08) && bounds(p) ? [{ ...p, beam }] : []
  })
  beaconLocations.sort((a, b) => Number(view.focus === String(b.beam.node.id)) - Number(view.focus === String(a.beam.node.id)))
  const separation = Math.max(12, 15 - (zoom - 1) * 1.5)
  const occupied = waypoints.map(({ point }) => point)
  for (const p of beaconLocations) {
    const active = activeEndpoints.has(String(p.beam.node.id))
    const margin = Math.min(6, cx, cy)
    const x = Math.max(margin, Math.min(width - margin, p.x))
    const y = Math.max(margin, Math.min(height - margin, p.y))
    const base = flat ? { x, y } : fitDisk(x, y, beaconLimit)
    let best = base
    let clearance = -1
    for (let step = 0; step <= 48; step++) {
      const angle = step * 2.39996
      const offset = separation * Math.sqrt(step / 5)
      const px = base.x + Math.cos(angle) * offset
      const py = base.y + Math.sin(angle) * offset
      if (!bounds({ x: px, y: py, z: p.z }, margin) || (!flat && Math.hypot(px - cx, py - cy) > beaconLimit)) continue
      const nearest = occupied.reduce((distance, q) => Math.min(distance, Math.hypot(q.x - px, q.y - py)), Infinity)
      if (nearest > clearance) {
        best = { x: px, y: py }
        clearance = nearest
      }
      if (nearest >= separation) break
    }
    Object.assign(p, best)
    occupied.push(p)
    labelled.push(dotBox(p, active ? 12 : 7))
  }
  const positioned = new Map(beaconLocations.map((p) => [String(p.beam.node.id), p]))
  const arcHits: ArcHit[] = []
  const arcs = routes.map((route) => {
    const { link, source, target, sourceId, targetId, trace } = route
    const active = link.key === activeRoute
    const start = geoPoint(source), end = geoPoint(target)
    const from = positioned.get(sourceId) ?? start
    const to = positioned.get(targetId) ?? end
    const detour = flat && active && trace && trace.hops.length > 2
    const points = flat
      ? detour
        ? flatDetourPath(from, to, trace.hops, flatPoint, cx, span)
        : flatArc(from, to, cx, span)
      : arcVectors(source, target).map((vector, index, vectors) => {
          const p = project(vector)
          if (p.z <= 0) return null
          const t = index / (vectors.length - 1)
          p.x += (from.x - start.x) * (1 - t) + (to.x - end.x) * t
          p.y += (from.y - start.y) * (1 - t) + (to.y - end.y) * t
          return { ...p, ...fitDisk(p.x, p.y, radius * 0.99) }
        })
    arcHits.push({ points, link })
    return { ...route, points, active }
  })

  ctx.font = waypointFont
  const waypointTags = waypoints.flatMap((waypoint) => {
    const { point, hop } = waypoint
    const text = `via ${cityNameEn(hop.city)}`
    const width = Math.ceil(ctx.measureText(text).width) + 10
    const box = placeLabel({ width, height: 20 }, waypointCandidates(point, width, 20), safe, labelled)
    waypoint.box = box
    return box ? [{ text, point, box }] : []
  })

  ctx.font = pillFont
  const pills: { text: string; box: LabelBox; color: string }[] = []
  const pillLimit = activeRoute ? 1 : 3
  for (const { link, points, active, color } of arcs) {
    if (pills.length >= pillLimit) break
    if ((activeRoute && !active) || link.probe.latest === null) continue
    const visible = points.flatMap((point, index) => {
      if (!point || !bounds(point, 4)) return []
      const previous = points[index - 1] ?? point, next = points[index + 1] ?? point
      const dx = next.x - previous.x, dy = next.y - previous.y
      const length = Math.hypot(dx, dy)
      return [{ point, normal: length ? { x: -dy / length, y: dx / length } : { x: 0, y: 1 } }]
    })
    const latency = latencyText(link.probe.latest)
    const asns = view.showAsn && active && link.sourceAsn && link.targetAsn
      ? `${link.sourceAsn}${link.reverse ? '⇄' : '→'}${link.targetAsn} · ${latency}`
      : undefined
    const offsets = active ? [0, -18, 18, -32, 32, -48, 48, -66, 66] : [0, -18, 18, -32, 32]
    for (const text of asns ? [asns, latency] : [latency]) {
      const width = Math.ceil(ctx.measureText(text).width) + 14
      const candidates = arcLabelCandidates(visible, width, 22, offsets)
      const box = placeLabel({ width, height: 22 }, candidates, safe, labelled, undefined, active ? 8 : 12)
      if (!box) continue
      pills.push({ text, box, color })
      break
    }
  }

  ctx.clearRect(0, 0, width, height)
  drawEarth(ctx, view, cx, cy, radius, sinLon, cosLon, sinLat, cosLat, data.texture)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (const [index, { link, points, active, tone, color }] of arcs.entries()) {
    const alpha = active ? 1 : activeRoute ? 0.28 : 0.86
    const arcWidth = active ? 2.4 : 1.5
    if (tone === 'red') ctx.setLineDash([4, 4])
    ctx.strokeStyle = light ? '#ffffffd8' : '#040d1acc'
    ctx.globalAlpha = alpha * 0.72
    ctx.lineWidth = arcWidth + 2
    stroke(ctx, points)
    ctx.strokeStyle = color
    ctx.globalAlpha = alpha
    ctx.lineWidth = arcWidth
    stroke(ctx, points)
    ctx.setLineDash([])
    if (!motion || link.probe.latest === null) continue
    const travel = ((timePhase * 0.16 + index * 0.173) % 1) * (points.length - 1)
    const packets = [travel]
    if (active && link.reverse?.latest != null) packets.push(points.length - 1 - travel)
    ctx.globalAlpha = activeRoute && !active ? 0.3 : 1
    for (const position of packets) {
      const start = points[Math.floor(position)]
      const end = points[Math.ceil(position)]
      if (!start || !end || Math.abs(start.x - end.x) > width * 0.5) continue
      const fraction = position % 1
      const x = start.x + (end.x - start.x) * fraction
      const y = start.y + (end.y - start.y) * fraction
      ctx.fillStyle = contrast
      disc(ctx, x, y, active ? 3.8 : 2.7)
      ctx.fillStyle = color
      disc(ctx, x, y, active ? 2.6 : 1.8)
    }
  }

  ctx.globalAlpha = 0.7
  ctx.strokeStyle = light ? '#334155' : '#94a3b8'
  ctx.lineWidth = 1
  ctx.beginPath()
  for (const { point, box } of waypointTags) {
    ctx.moveTo(point.x, point.y)
    ctx.lineTo(
      Math.max(box.x, Math.min(point.x, box.x + box.width)),
      Math.max(box.y, Math.min(point.y, box.y + box.height)),
    )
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

  ctx.save()
  if (!flat) {
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, tau)
    ctx.clip()
  }
  for (const [index, point] of beaconLocations.entries()) {
    const id = String(point.beam.node.id)
    drawBeacon(ctx, point, activeEndpoints.has(id), peers.has(id), light, motion ? timePhase + index * 0.41 : undefined)
  }
  ctx.restore()
  ctx.globalAlpha = 1
  ctx.font = pillFont
  for (const { text, box, color } of pills) {
    drawTag(ctx, box, tagFill, tagBorder, Math.floor(box.height / 2))
    ctx.fillStyle = color
    ctx.fillText(text, box.x + 7, box.y + box.height / 2)
  }
  ctx.textBaseline = 'alphabetic'

  const endpoints = waypoints.map(({ point: { x, y }, box }) => ({ x, y, box, radius: waypointRadius }))
  return { beacons: beaconLocations, endpoints, arcs: arcHits }
}

const inside = (x: number, y: number, box?: LabelBox) =>
  box && x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height

export function hitEndpoint(x: number, y: number, endpoints: GlobeHits['endpoints']) {
  return endpoints.some((p) => inside(x, y, p.box) || Math.hypot(x - p.x, y - p.y) <= Math.max(12, p.radius + 7))
}

export function hitGlobe(x: number, y: number, hits: GlobeHits) {
  let nearest: PositionedBeacon | undefined
  let distance = 18
  for (const beacon of hits.beacons) {
    const candidate = Math.hypot(x - beacon.x, y - beacon.y)
    if (candidate > distance || (nearest && candidate === distance)) continue
    nearest = beacon
    distance = candidate
  }
  if (nearest) return { x, y, beacon: nearest.beam }
  const arc = hitArc(x, y, hits)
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

export function hitArc(x: number, y: number, { arcs, endpoints }: Pick<GlobeHits, 'arcs' | 'endpoints'>) {
  if (hitEndpoint(x, y, endpoints)) return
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
