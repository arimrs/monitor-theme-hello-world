import { geoEquirectangular, geoGraticule, geoOrthographic, geoPath } from 'd3-geo'
import { shadedEarth } from './earth-relief'
import { worldPolygons } from '../data/worldPolygons'
import { worldDots } from '../data/worldDots'
import { greatCircle, unit, type Vector } from './geo'
import { latencyColor, latencyText, type MeshLink } from './mesh'
import type { RouteHop, RouteTrace } from './routing'
import type { Geo, GlobeMode, Node } from './types'

export type Beacon = { node: Node; geo: Geo; asn: string; pop: string }
export type Point = { x: number; y: number; z: number }
export type PositionedBeacon = Point & {
  beam: Beacon
  label?: { x: number; y: number; width: number; height: number }
}
export type ArcHit = { points: (Point | null)[]; link: MeshLink }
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
const sphereRadius = ({ width, height, zoom }: Dimensions) => Math.min(width * 0.36, height * 0.385) * zoom
const mapScale = ({ width, height, zoom }: Dimensions) => Math.min(width / 405, height / 230) * zoom
export const clampGlobeZoom = (zoom: number) => Math.max(0.68, Math.min(2.8, zoom))
export const wheelZoomFactor = (deltaPixels: number) => Math.max(0.75, Math.min(1.35, Math.exp(-deltaPixels * 0.0014)))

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
    if (raster) {
      g.fillStyle = light ? '#0c3b52' : '#8efaff'
      const dotRadius = Math.max(1.1, radius * 0.0072)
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
      g.save()
      g.beginPath()
      g.arc(cx, cy, radius, 0, tau)
      g.clip()
      g.fillStyle = light ? '#16384d14' : '#020a1622'
      for (let y = cy - radius; y < cy + radius; y += 3.5) g.fillRect(cx - radius, y, radius * 2, 0.8)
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
    } else {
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

export function renderGlobe(ctx: CanvasRenderingContext2D, data: GlobeData, view: View) {
  const { width, height, light, mode, time, motion } = view
  const flat = mode === 'raster-flat'
  const nebula = mode === 'nebula-globe'
  const cx = width * (view.focus && width <= 620 ? 0.73 : 0.5)
  const cy = height * 0.49
  const radius = sphereRadius(view)
  const sinLon = Math.sin(view.lon * rad),
    cosLon = Math.cos(view.lon * rad)
  const sinLat = Math.sin(view.lat * rad),
    cosLat = Math.cos(view.lat * rad)
  const grid = light ? '#47647a' : '#97acbb'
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
  const flatPoint = (lat: number, lng: number): Point => ({
    x: cx + (((((lng - view.lon + 540) % 360) + 360) % 360) - 180) * flatScale,
    y: cy - (lat - view.lat) * flatScale,
    z: 1,
  })
  const geoPoint = ({ lat, lng }: Geo) => (flat ? flatPoint(lat, lng) : project(unit(lat, lng)))
  const bounds = (p: Point, margin = 0) =>
    p.x >= margin && p.x <= width - margin && p.y >= margin && p.y <= height - margin

  ctx.clearRect(0, 0, width, height)
  drawEarth(ctx, view, cx, cy, radius, sinLon, cosLon, sinLat, cosLat, data.texture)
  const beaconLocations: PositionedBeacon[] = data.beacons.flatMap((beam) => {
    const p = geoPoint(beam.geo)
    return p.z > 0.055 && bounds(p) ? [{ ...p, beam }] : []
  })
  const occupied: Point[] = []
  for (const p of beaconLocations) {
    const base = { ...p }
    for (let step = 0; occupied.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 20); step++) {
      const angle = step * 2.39996
      const offset = 22 * Math.sqrt(1 + step / 4)
      p.x = base.x + Math.cos(angle) * offset
      p.y = base.y + Math.sin(angle) * offset
    }
    occupied.push(p)
  }
  const positioned = new Map(beaconLocations.map((p) => [String(p.beam.node.id), p]))
  const arcHits: ArcHit[] = []
  const lineLabels: { text: string; point: Point; color: string }[] = []
  const transitWaypoints: { hop: RouteHop; point: Point; color: string; showLabel: boolean }[] = []
  const ordered = view.hover
    ? [
        ...data.links.filter((link) => link.key !== view.hover),
        ...data.links.filter((link) => link.key === view.hover),
      ]
    : data.links
  for (const [index, link] of ordered.entries()) {
    if (!link.sourceGeo || !link.targetGeo) continue
    const sourceId = String(link.source.id)
    const targetId = String(link.target.id)
    const focused = !view.focus || view.focus === sourceId || view.focus === targetId
    const hovered = view.hover === link.key
    if (!focused && !hovered) continue
    const from = positioned.get(sourceId) ?? geoPoint(link.sourceGeo)
    const to = positioned.get(targetId) ?? geoPoint(link.targetGeo)
    const trace = flat ? data.routes?.get(link.key) : undefined
    const hasDetour = Boolean(flat && trace && trace.hops.length > 2)
    // 3D modes ALWAYS render clean direct great-circle arcs; 2D mode enables city-level detour routing!
    const points = flat
      ? hasDetour && trace
        ? flatDetourPath(from, to, trace.hops, flatPoint, cx, flatScale * 360)
        : flatArc(from, to, cx, flatScale * 360)
      : arcVectors(link.sourceGeo, link.targetGeo).map((vector) => {
          const p = project(vector)
          return p.z >= 0 || Math.hypot(p.x - cx, p.y - cy) > radius + 1 ? p : null
        })
    if (flat && !points.length) continue
    if (!flat) {
      const start = geoPoint(link.sourceGeo),
        end = geoPoint(link.targetGeo)
      points.forEach((p, i) => {
        if (!p) return
        const t = i / (points.length - 1)
        p.x += (from.x - start.x) * (1 - t) + (to.x - end.x) * t
        p.y += (from.y - start.y) * (1 - t) + (to.y - end.y) * t
      })
    }
    arcHits.push({ points, link })
    const tone = latencyColor(link.probe.latest, link.probe.loss)
    const color = (light ? darkTones : tones)[tone]
    const arcAlpha = hovered ? 1 : view.hover ? 0.24 : view.detailed ? 0.94 : 0.86
    const arcWidth = hovered ? 3.2 : hasDetour ? 2.1 : 1.9
    if (tone === 'red') ctx.setLineDash([4, 4])
    // High-contrast backing halo so routes stay razor-sharp over bright land or ocean
    ctx.strokeStyle = light ? '#ffffffd8' : '#040d1acc'
    ctx.globalAlpha = arcAlpha * 0.72
    ctx.lineWidth = arcWidth + 2.0
    stroke(ctx, points)
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.globalAlpha = arcAlpha
    ctx.lineWidth = arcWidth
    if (hovered) {
      ctx.shadowColor = color
      ctx.shadowBlur = 9
    }
    stroke(ctx, points)
    ctx.shadowBlur = 0
    ctx.setLineDash([])
    if (hasDetour && trace && (!view.hover || hovered)) {
      for (const hop of trace.hops) {
        if (hop.isEndpoint) continue
        const wp = flatPoint(hop.lat, hop.lng)
        if (!bounds(wp, 10)) continue
        transitWaypoints.push({ hop, point: wp, color, showLabel: hovered || Boolean(view.focus) })
      }
    }
    const step = Math.floor(((timePhase * 0.19 + index * 0.173) % 1) * points.length)
    const tip = points[step]
    if (tip && link.probe.latest !== null) {
      ctx.globalAlpha = view.hover && !hovered ? 0.3 : 1
      ctx.fillStyle = light ? '#ffffff' : '#040d1a'
      disc(ctx, tip.x, tip.y, hovered ? 4.8 : 3.5)
      ctx.fillStyle = color
      disc(ctx, tip.x, tip.y, hovered ? 3.4 : 2.3)
      if (hovered && link.reverse?.latest != null) {
        const returning = points[points.length - 1 - step]
        if (returning) {
          ctx.fillStyle = light ? '#ffffff' : '#040d1a'
          disc(ctx, returning.x, returning.y, 4.8)
          ctx.fillStyle = color
          disc(ctx, returning.x, returning.y, 3.4)
        }
      }
    }
    const visiblePoints = points.filter((p): p is Point => p !== null && bounds(p, 12))
    const middle = visiblePoints[Math.floor(visiblePoints.length / 2)]
    if (middle && (!view.hover || hovered)) {
      const peer = link.reverse ? '⇄' : '→'
      const detourSuffix = hasDetour && trace && hovered ? ` · 经${trace.hops.length - 2}城` : ''
      lineLabels.push({
        text:
          view.showAsn && (view.detailed || hovered)
            ? `${link.sourceAsn || 'ASN 未知'} ${peer} ${link.targetAsn || 'ASN 未知'} · ${latencyText(link.probe.latest)}${detourSuffix}`
            : latencyText(link.probe.latest),
        point: middle,
        color,
      })
    }
  }
  if (transitWaypoints.length) {
    const seenCities = new Set<string>()
    ctx.font = '600 10px "Inter Variable", "PingFang SC", sans-serif'
    ctx.textAlign = 'center'
    for (const { hop, point, color, showLabel } of transitWaypoints) {
      if (seenCities.has(hop.city)) continue
      seenCities.add(hop.city)
      const wx = Math.round(point.x)
      const wy = Math.round(point.y)
      ctx.globalAlpha = 1
      ctx.fillStyle = light ? '#f8fafc' : '#0b1220'
      ctx.strokeStyle = color
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.arc(wx, wy, 3.6, 0, tau)
      ctx.fill()
      ctx.stroke()
      if (showLabel) {
        const tag = `${hop.city} ${Math.round(hop.rtt)}ms`
        const tw = ctx.measureText(tag).width + 10
        const tx = Math.round(Math.max(tw / 2 + 4, Math.min(width - tw / 2 - 4, wx)))
        const ty = Math.round(wy - 14)
        ctx.fillStyle = light ? '#fffffffa' : '#0c1524f5'
        ctx.strokeStyle = light ? '#64748b80' : '#7dd3fc66'
        ctx.lineWidth = 0.8
        ctx.beginPath()
        ctx.roundRect(tx - tw / 2, ty - 8, tw, 16, 5)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = light ? '#0f172a' : '#f1f5f9'
        ctx.fillText(tag, tx, ty + 3)
      }
    }
  }
  ctx.globalAlpha = 1
  const topSafe = width <= 560 ? 96 : 54
  const bottomSafe = 46
  const labelled: { x: number; y: number; width: number }[] = []
  for (const [index, position] of beaconLocations.entries()) {
    const { x, y, beam } = position
    const active = view.focus === String(beam.node.id)
    const color = active
      ? '#38e0ff'
      : beam.node.online
        ? light
          ? '#047857'
          : '#22f3a8'
        : light
          ? '#be123c'
          : '#ff5a79'
    // High-contrast beacon: outer glow + dark/light contrast ring + bright core + specular center
    ctx.fillStyle = color
    ctx.globalAlpha = active ? 0.36 : 0.28
    disc(ctx, x, y, active ? 15 : 10)
    ctx.globalAlpha = 1
    ctx.fillStyle = light ? '#ffffff' : '#040d1a'
    disc(ctx, x, y, active ? 7.2 : 5.4)
    ctx.fillStyle = color
    disc(ctx, x, y, active ? 5.2 : 3.8)
    ctx.fillStyle = '#ffffff'
    ctx.globalAlpha = 0.9
    disc(ctx, x, y, active ? 2.0 : 1.35)
    ctx.strokeStyle = color
    ctx.globalAlpha = active ? 0.85 : 0.65
    ctx.lineWidth = active ? 1.5 : 1.1
    ctx.beginPath()
    ctx.arc(x, y, active ? 10.5 : 7.2, 0, tau)
    ctx.stroke()
    if (motion && (nebula || active)) {
      const phase = (timePhase * 0.65 + index * 0.2) % 1
      ctx.globalAlpha = (1 - phase) * 0.65
      ctx.beginPath()
      ctx.arc(x, y, 8 + 14 * phase, 0, tau)
      ctx.stroke()
    }
    if (!bounds(position, 7)) continue
    const right = x >= cx
    const asn = active && view.showAsn && beam.asn
    const boxH = asn ? 26 : 18
    ctx.font = '600 11px "JetBrains Mono Variable", "Inter Variable", sans-serif'
    const labelWidth =
      Math.max(Math.min(125, ctx.measureText(beam.pop).width), asn ? ctx.measureText(asn).width : 0) + 14
    const labelX = Math.round(Math.max(6, Math.min(width - labelWidth - 6, right ? x + 18 : x - 18 - labelWidth)))
    const labelY = [0, 29, -29, 58, -58, 87, -87]
      .map((dy) => Math.round(y + dy - 12))
      .find(
        (top) =>
          top >= topSafe &&
          top <= height - bottomSafe - boxH &&
          !beaconLocations.some(
            (p) =>
              p.x > labelX - 7 && p.x < labelX + labelWidth + 7 && p.y > top - 7 && p.y < top + (asn ? 33 : 25),
          ) &&
          !labelled.some(
            (box) =>
              Math.abs(box.y - top) < 27 && labelX < box.x + box.width + 2 && labelX + labelWidth + 2 > box.x,
          ),
      )
    if (labelY === undefined) continue
    position.label = { x: labelX, y: labelY, width: labelWidth, height: boxH }
    labelled.push(position.label)
    ctx.globalAlpha = 0.8
    ctx.strokeStyle = light ? '#334155' : '#94a3b8'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(right ? labelX : labelX + labelWidth, labelY + 10)
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.fillStyle = light ? '#fffffff8' : '#081120f5'
    ctx.strokeStyle = active ? color : light ? '#64748b80' : '#7dd3fc55'
    ctx.lineWidth = active ? 1.2 : 0.85
    ctx.beginPath()
    ctx.roundRect(labelX, labelY, labelWidth, boxH, 5)
    ctx.fill()
    ctx.stroke()
    ctx.textAlign = 'left'
    ctx.fillStyle = light ? '#0f172a' : '#f8fafc'
    ctx.fillText(beam.pop, labelX + 7, labelY + 13, 125)
    if (asn) {
      ctx.font = '600 9.5px "JetBrains Mono Variable", monospace'
      ctx.fillStyle = light ? '#334155' : '#cbd5e1'
      ctx.fillText(asn, labelX + 7, labelY + 23)
    }
  }
  ctx.globalAlpha = 1
  ctx.font = '600 10.5px "JetBrains Mono Variable", "Inter Variable", monospace'
  ctx.textAlign = 'center'
  let pillCount = 0
  for (const { text, point, color } of lineLabels) {
    const half = Math.ceil(ctx.measureText(text).width / 2 + 8)
    const x = Math.round(Math.min(width - half - 6, Math.max(half + 6, point.x)))
    const py = Math.round(Math.max(topSafe + 12, Math.min(height - bottomSafe - 12, point.y)))
    if (
      !view.hover &&
      (pillCount >= (view.detailed ? 5 : 7) ||
        labelled.some(
          (box) => Math.abs(box.y + 10 - py) < 24 && x + half + 4 > box.x && x - half - 4 < box.x + box.width,
        ))
    )
      continue
    labelled.push({ x: x - half, y: py - 10, width: half * 2 })
    pillCount++
    ctx.fillStyle = light ? '#fffffff8' : '#07101ef8'
    ctx.strokeStyle = color
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.roundRect(x - half, py - 10, half * 2, 20, 8)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = color
    ctx.fillText(text, x, py + 4)
  }

  return { beacons: beaconLocations, arcs: arcHits }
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

function flatArc(from: Point, to: Point, center: number, span: number, steps = 36, curvature = 0.29) {
  const dx = to.x - from.x
  const wrap = Math.abs(dx) > span / 2
  const unwrapped = wrap ? dx - Math.sign(dx) * span : dx
  const bend = Math.min(87, Math.hypot(unwrapped, to.y - from.y) * curvature + 6)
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
