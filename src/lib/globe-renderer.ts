import { geoEquirectangular, geoGraticule, geoOrthographic, geoPath } from 'd3-geo'
import { shadedEarthViewport } from './earth-relief'
import { WORLD_POLY_SCALE, worldPolygons } from '../data/worldPolygons'
import { WORLD_BORDER_SCALE, worldBorders } from '../data/worldBorders'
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
  green: '#34d399',
  cyan: '#60a5fa',
  amber: '#f59e0b',
  rose: '#f472b6',
  red: '#f87171',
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
  if (view.width <= 0 || view.height <= 0 || ![factor, x, y].every(Number.isFinite))
    return { lon: view.lon, lat: view.lat, zoom: view.zoom }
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
  if (view.width <= 0 || view.height <= 0 || ![dx, dy].every(Number.isFinite)) return { lon: 0, lat: 0 }
  const rate = flat ? 1 / mapScale(view) : 1 / (sphereRadius(view) * rad)
  // Longitude circles shrink towards the poles. Match the local scale at the front of the sphere.
  const horizontalRate = flat ? rate : rate / Math.max(0.15, Math.cos(view.lat * rad))
  return { lon: -dx * horizontalRate, lat: dy * rate }
}

function decodeDelta(encoded: number[], scale: number): [number, number][] {
  const out: [number, number][] = new Array(encoded.length / 2)
  let x = 0
  let y = 0
  for (let i = 0, k = 0; i < encoded.length; i += 2, k++) {
    x += encoded[i]
    y += encoded[i + 1]
    out[k] = [x / scale, y / scale]
  }
  return out
}

function decimateRing(ring: [number, number][], minDistSq: number): [number, number][] {
  if (ring.length <= 6) return ring
  const out: [number, number][] = [ring[0]]
  let last = ring[0]
  for (let i = 1; i < ring.length - 1; i++) {
    const pt = ring[i]
    const dx = pt[0] - last[0]
    const dy = pt[1] - last[1]
    if (dx * dx + dy * dy >= minDistSq) {
      out.push(pt)
      last = pt
    }
  }
  out.push(ring[ring.length - 1])
  return out.length >= 4 ? out : ring
}

// Natural Earth 1:50m coastlines & interior international borders clipped by the exact spherical camera.
const decodedPolygons = worldPolygons.map((poly) => poly.map((ring) => decodeDelta(ring, WORLD_POLY_SCALE)))
const geography = {
  type: 'MultiPolygon' as const,
  coordinates: decodedPolygons,
}
// Simplified interactive geometry (~2,100 vertices) sustains 60 Hz during active spin/zoom; full 50m renders when settled.
const geographyInteractive = {
  type: 'MultiPolygon' as const,
  coordinates: decodedPolygons
    .filter((poly) => poly[0].length >= 16)
    .map((poly) => [decimateRing(poly[0], 0.65 * 0.65)]),
}
const countryBorders = {
  type: 'MultiLineString' as const,
  coordinates: worldBorders.map((line) => decodeDelta(line, WORLD_BORDER_SCALE)),
}
const gridLinesCoarse = geoGraticule().step([30, 15])()
const gridLinesFine = geoGraticule().step([10, 10])()
const dotCount = worldDots.length / 2
const worldDotXYZ = new Float32Array(dotCount * 3)
for (let i = 0; i < dotCount; i++) {
  const v = unit(worldDots[i * 2], worldDots[i * 2 + 1])
  worldDotXYZ[i * 3] = v[0]
  worldDotXYZ[i * 3 + 1] = v[1]
  worldDotXYZ[i * 3 + 2] = v[2]
}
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
    liquid = mode === 'liquid-globe',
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
    const path = geoPath(projection.precision(moving ? 2.0 : 0.35), g)
    const activeLand = moving ? geographyInteractive : geography
    if (!flat) {
      // Soft atmospheric ambient glow & contact shadow floating in open air
      if (raster) {
        const aura = g.createRadialGradient(cx, cy, radius * 0.78, cx, cy, radius * 1.18)
        aura.addColorStop(0, light ? 'rgba(255, 255, 255, 0.88)' : 'rgba(16, 185, 129, 0.08)')
        aura.addColorStop(0.55, light ? 'rgba(255, 255, 255, 0.34)' : 'rgba(30, 41, 59, 0.14)')
        aura.addColorStop(1, 'rgba(0, 0, 0, 0)')
        g.fillStyle = aura
        disc(g, cx, cy, radius * 1.18)
      }
      g.save()
      g.translate(cx, cy + radius * 0.96)
      g.scale(1, 0.15)
      const shadow = g.createRadialGradient(0, 0, 0, 0, 0, radius * 0.96)
      shadow.addColorStop(0, light ? 'rgba(15, 23, 42, 0.06)' : 'rgba(2, 6, 14, 0.52)')
      shadow.addColorStop(0.62, light ? 'rgba(15, 23, 42, 0.025)' : 'rgba(2, 6, 14, 0.20)')
      shadow.addColorStop(1, 'rgba(0, 0, 0, 0)')
      g.fillStyle = shadow
      disc(g, 0, 0, radius * 0.96)
      g.restore()
    }

    if (raster) {
      // Cobe / Stripe-grade pure sculptural dotted sphere: clean porcelain pearl (light) / obsidian (dark)
      const sphere = g.createRadialGradient(cx - radius * 0.32, cy - radius * 0.36, radius * 0.04, cx, cy, radius)
      if (light) {
        sphere.addColorStop(0, '#ffffff')
        sphere.addColorStop(0.58, '#f8fafc')
        sphere.addColorStop(0.86, '#e8eef5')
        sphere.addColorStop(1, '#d6e0ea')
      } else {
        sphere.addColorStop(0, '#1c2432')
        sphere.addColorStop(0.58, '#111722')
        sphere.addColorStop(0.88, '#0a0f18')
        sphere.addColorStop(1, '#06090f')
      }
      g.fillStyle = sphere
      disc(g, cx, cy, radius)

      // 3-tier depth-shaded Fibonacci sphere land lattice (ultra-crisp, zero filled polygon mud)
      const baseDot = Math.max(0.85, Math.min(1.65, radius * 0.0056))
      const tiers = light
        ? [
            { minZ: 0.52, maxZ: 2, r: baseDot, color: 'rgba(30, 41, 59, 0.78)' },
            { minZ: 0.20, maxZ: 0.52, r: baseDot * 0.88, color: 'rgba(51, 65, 85, 0.46)' },
            { minZ: 0.02, maxZ: 0.20, r: baseDot * 0.72, color: 'rgba(100, 116, 139, 0.20)' },
          ]
        : [
            { minZ: 0.52, maxZ: 2, r: baseDot, color: 'rgba(226, 232, 240, 0.76)' },
            { minZ: 0.20, maxZ: 0.52, r: baseDot * 0.88, color: 'rgba(148, 163, 184, 0.42)' },
            { minZ: 0.02, maxZ: 0.20, r: baseDot * 0.72, color: 'rgba(100, 116, 139, 0.16)' },
          ]
      for (const tier of tiers) {
        g.fillStyle = tier.color
        const dr = tier.r
        g.beginPath()
        for (let i = 0; i < dotCount; i++) {
          const idx = i * 3
          const vx = worldDotXYZ[idx]
          const vy = worldDotXYZ[idx + 1]
          const vz = worldDotXYZ[idx + 2]
          const forward = vz * cosLon + vx * sinLon
          const z = vy * sinLat + forward * cosLat
          if (z <= tier.minZ || z > tier.maxZ) continue
          const px = cx + radius * (vx * cosLon - vz * sinLon)
          const py = cy - radius * (vy * cosLat - forward * sinLat)
          if (px < -3 || px > width + 3 || py < -3 || py > height + 3) continue
          g.moveTo(px + dr, py)
          g.arc(px, py, dr, 0, tau)
        }
        g.fill()
      }

      // On deep zoom (> 1.65x), gently cross-fade whisper-thin 1:50m coastlines & country borders for precision
      if (view.zoom > 1.65 && !moving) {
        const detailAlpha = Math.min(1, (view.zoom - 1.65) / 0.85)
        g.beginPath()
        path(geography)
        g.strokeStyle = light
          ? `rgba(71, 85, 105, ${(0.28 * detailAlpha).toFixed(3)})`
          : `rgba(148, 163, 184, ${(0.28 * detailAlpha).toFixed(3)})`
        g.lineWidth = 0.7
        g.lineJoin = 'round'
        g.stroke()

        g.beginPath()
        path(countryBorders)
        g.strokeStyle = light
          ? `rgba(100, 116, 139, ${(0.22 * detailAlpha).toFixed(3)})`
          : `rgba(148, 163, 184, ${(0.18 * detailAlpha).toFixed(3)})`
        g.lineWidth = 0.55
        g.stroke()
      }

      // Delicate porcelain/obsidian outer specular rim
      g.strokeStyle = light ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.20)'
      g.lineWidth = 1
      g.beginPath()
      g.arc(cx, cy, radius, 0, tau)
      g.stroke()
      const rim = g.createRadialGradient(cx, cy, radius * 0.90, cx, cy, radius)
      rim.addColorStop(0, 'rgba(255, 255, 255, 0)')
      rim.addColorStop(0.84, light ? 'rgba(255, 255, 255, 0.25)' : 'rgba(255, 255, 255, 0.03)')
      rim.addColorStop(1, light ? 'rgba(255, 255, 255, 0.72)' : 'rgba(226, 232, 240, 0.14)')
      g.fillStyle = rim
      disc(g, cx, cy, radius)
    } else {
      // Architectural cartographic ocean base (Liquid / Atmosphere / 2D)
      const ocean = flat
        ? g.createLinearGradient(0, 0, width, height)
        : g.createRadialGradient(cx - radius * 0.36, cy - radius * 0.42, 0, cx, cy, radius)
      if (flat) {
        ocean.addColorStop(0, light ? '#e8f0f6' : '#0d141f')
        ocean.addColorStop(1, light ? '#d7e3ee' : '#080d14')
      } else {
        ocean.addColorStop(0, light ? '#dce9f5' : '#15273e')
        ocean.addColorStop(1, light ? '#b8cee3' : '#08101c')
      }
      g.fillStyle = ocean
      if (flat) g.fillRect(0, 0, width, height)
      else disc(g, cx, cy, radius)

      // Subtle graticule behind land for flat/liquid modes
      const activeGrid = view.zoom >= 2.0 ? gridLinesFine : gridLinesCoarse
      if (!atmosphere || !texture) {
        g.strokeStyle = light ? 'rgba(30, 50, 76, 0.10)' : 'rgba(148, 173, 201, 0.10)'
        g.lineWidth = view.zoom >= 2.0 ? 0.45 : 0.55
        g.beginPath()
        path(activeGrid)
        g.stroke()
      }

      // 50m Landmasses (skipped when Atmosphere texture covers the entire sphere)
      if (!atmosphere || !texture) {
        const land = g.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius)
        if (flat) {
          land.addColorStop(0, light ? '#ffffff' : '#243244')
          land.addColorStop(1, light ? '#eef3f8' : '#182230')
        } else {
          land.addColorStop(0, light ? '#cedbe6' : '#263b52')
          land.addColorStop(1, light ? '#b4c6d8' : '#182739')
        }
        g.fillStyle = land
        g.beginPath()
        path(activeLand)
        g.fill()
      }

      // Viewport-exact 4K Earth relief projection (full in Atmosphere, subtle tactile relief in Liquid)
      if (texture && !flat && (atmosphere || liquid)) {
        const patch = shadedEarthViewport(
          texture,
          view.lon,
          view.lat,
          cx,
          cy,
          radius,
          width,
          height,
          view.dpr,
          moving,
        )
        if (patch) {
          g.save()
          if (atmosphere) {
            g.beginPath()
            g.arc(cx, cy, radius, 0, tau)
            g.clip()
            g.globalAlpha = 1
            g.drawImage(patch.canvas, patch.dx, patch.dy, patch.dw, patch.dh)
          } else if (liquid) {
            g.clip()
            g.globalCompositeOperation = 'soft-light'
            g.globalAlpha = light ? 0.24 : 0.34
            g.drawImage(patch.canvas, patch.dx, patch.dy, patch.dw, patch.dh)
          }
          g.restore()
        }
      }

      // Crisp Natural Earth 1:50m coastlines (while Atmosphere spins unzoomed, 4K texture coastlines suffice for 60 Hz)
      if (!atmosphere || !texture || !moving || view.zoom >= 1.35) {
        if (atmosphere && texture) {
          g.beginPath()
          path(activeLand)
        }
        g.strokeStyle = atmosphere && texture
          ? (light ? 'rgba(18, 42, 62, 0.28)' : 'rgba(210, 228, 244, 0.24)')
          : (light ? 'rgba(65, 88, 114, 0.40)' : 'rgba(148, 173, 201, 0.44)')
        g.lineWidth = atmosphere && texture ? 0.6 : (flat ? 0.72 : 0.82)
        g.lineJoin = 'round'
        g.stroke()
      }

      // Interior international country borders (drawn separately so coastlines are never double-stroked)
      if (!moving || view.zoom >= 1.5) {
        g.beginPath()
        path(countryBorders)
        g.strokeStyle = atmosphere && texture
          ? (light ? 'rgba(24, 48, 70, 0.28)' : 'rgba(224, 236, 248, 0.24)')
          : (light ? 'rgba(84, 106, 132, 0.24)' : 'rgba(130, 154, 182, 0.24)')
        g.lineWidth = view.zoom >= 1.8 ? 0.65 : 0.5
        g.stroke()
      }

      // Graticule on top of satellite relief (ultra subtle)
      if (atmosphere && texture && !moving) {
        g.strokeStyle = light ? 'rgba(255, 255, 255, 0.16)' : 'rgba(203, 222, 242, 0.11)'
        g.lineWidth = 0.45
        g.beginPath()
        path(activeGrid)
        g.stroke()
      }

      if (!flat) {
        if (!atmosphere || !texture) {
          const shade = g.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius)
          shade.addColorStop(0, light ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.06)')
          shade.addColorStop(0.5, 'rgba(15, 23, 42, 0)')
          shade.addColorStop(1, light ? 'rgba(15, 23, 42, 0.14)' : 'rgba(2, 6, 14, 0.42)')
          g.fillStyle = shade
          disc(g, cx, cy, radius)
        }
        g.strokeStyle = light ? 'rgba(15, 23, 42, 0.16)' : 'rgba(148, 173, 201, 0.24)'
        g.lineWidth = 1
        g.beginPath()
        g.arc(cx, cy, radius, 0, tau)
        g.stroke()
        const rim = g.createRadialGradient(cx, cy, radius * 0.91, cx, cy, radius)
        rim.addColorStop(0, 'rgba(255, 255, 255, 0)')
        rim.addColorStop(0.84, light ? 'rgba(255, 255, 255, 0.16)' : (atmosphere ? 'rgba(130, 184, 236, 0.08)' : 'rgba(255, 255, 255, 0.03)'))
        rim.addColorStop(1, light ? 'rgba(255, 255, 255, 0.42)' : (atmosphere ? 'rgba(148, 198, 246, 0.26)' : 'rgba(203, 218, 236, 0.14)'))
        g.fillStyle = rim
        disc(g, cx, cy, radius)
      }
    }
    cache = { key, canvas: surface }
    surfaces.set(ctx.canvas, cache)
  }
  ctx.drawImage(cache.canvas, 0, 0, width, height)
}

const waypointRadius = 3.6
const waypointFont = '600 11.5px "Inter Variable", "PingFang SC", "Microsoft YaHei", sans-serif'
const pillFont = '600 11.5px "JetBrains Mono Variable", "Inter Variable", monospace'

function drawTag(ctx: CanvasRenderingContext2D, box: LabelBox, fill: string, border: string, radius = 6) {
  ctx.beginPath()
  ctx.roundRect(box.x, box.y, box.width, box.height, radius)
  ctx.save()
  ctx.shadowColor = 'rgba(2, 6, 14, 0.28)'
  ctx.shadowBlur = 8
  ctx.shadowOffsetY = 2
  ctx.fillStyle = fill
  ctx.fill()
  ctx.restore()
  ctx.strokeStyle = border
  ctx.lineWidth = 1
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
  const color = active ? (light ? '#0284c7' : '#38bdf8')
    : beam.node.online ? (light ? '#059669' : '#10b981') : (light ? '#dc2626' : '#f43f5e')
  const haloRadius = active ? 13.5 : peer ? 9.5 : 8
  const core = active ? 4.5 : peer ? 3.5 : 3
  const depth = Math.max(0, Math.min(1, (z - 0.08) / (0.25 - 0.08)))
  const baseAlpha = 0.72 + 0.28 * depth * depth * (3 - 2 * depth)

  // Subtle restrained optical halo (no oversized neon airbrush blur)
  const halo = ctx.createRadialGradient(x, y, core * 0.6, x, y, haloRadius)
  halo.addColorStop(0, color + (light ? '55' : '66'))
  halo.addColorStop(0.5, color + (light ? '1a' : '22'))
  halo.addColorStop(1, color + '00')
  ctx.fillStyle = halo
  ctx.globalAlpha = baseAlpha
  disc(ctx, x, y, haloRadius)

  // Precision instrument reticle on active node
  if (active) {
    ctx.strokeStyle = color
    ctx.lineWidth = 1.25
    ctx.globalAlpha = 0.85
    ctx.beginPath()
    ctx.arc(x, y, 8.8, 0, tau)
    ctx.stroke()
  }
  if (time !== undefined && active) {
    const phase = (time * 0.42) % 1
    ctx.strokeStyle = color
    ctx.lineWidth = 1
    ctx.globalAlpha = (1 - phase) * 0.28
    ctx.beginPath()
    ctx.arc(x, y, 9 + phase * 6, 0, tau)
    ctx.stroke()
  }

  // Crisp contrast casing + solid precision dot + subtle core pinpoint
  ctx.globalAlpha = baseAlpha
  ctx.fillStyle = light ? 'rgba(255, 255, 255, 0.94)' : 'rgba(9, 14, 23, 0.88)'
  disc(ctx, x, y, core + 1.35)
  ctx.fillStyle = color
  disc(ctx, x, y, core)
  ctx.fillStyle = active ? '#f8fafc' : (light ? '#ffffffd8' : '#e2fdf3')
  disc(ctx, x, y, active ? 1.8 : 1.1)
  ctx.globalAlpha = 1
}

export function renderGlobe(ctx: CanvasRenderingContext2D, data: GlobeData, view: View): GlobeHits {
  const { width, height, light, mode, time, motion, zoom } = view
  if (width <= 0 || height <= 0 || zoom <= 0 || view.dpr <= 0 ||
    ![width, height, zoom, view.lat, view.lon, view.dpr].every(Number.isFinite))
    return { beacons: [], endpoints: [], arcs: [] }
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
  const contrast = light ? '#ffffff' : '#080e18'
  const tagFill = light ? 'rgba(255, 255, 255, 0.94)' : 'rgba(11, 17, 27, 0.90)'
  const tagBorder = light ? 'rgba(15, 23, 42, 0.16)' : 'rgba(203, 213, 225, 0.24)'
  const passiveInk = light ? '#334155' : '#cbd5e1'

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
    const alpha = active ? 0.96 : activeRoute ? 0.24 : 0.82
    const arcWidth = active ? 2.1 : 1.35
    if (tone === 'red') ctx.setLineDash([4, 4])
    ctx.strokeStyle = light ? 'rgba(255, 255, 255, 0.82)' : 'rgba(6, 11, 20, 0.80)'
    ctx.globalAlpha = alpha * 0.78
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
    ctx.globalAlpha = activeRoute && !active ? 0.26 : 0.96
    for (const position of packets) {
      const start = points[Math.floor(position)]
      const end = points[Math.ceil(position)]
      if (!start || !end || Math.abs(start.x - end.x) > width * 0.5) continue
      const fraction = position % 1
      const x = start.x + (end.x - start.x) * fraction
      const y = start.y + (end.y - start.y) * fraction
      ctx.fillStyle = contrast
      disc(ctx, x, y, active ? 3.4 : 2.5)
      ctx.fillStyle = color
      disc(ctx, x, y, active ? 2.2 : 1.6)
    }
  }

  ctx.globalAlpha = 0.65
  ctx.strokeStyle = light ? '#475569' : '#94a3b8'
  ctx.lineWidth = 0.9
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
    ctx.fillStyle = light ? '#ffffffeb' : '#0f1726ee'
    ctx.strokeStyle = passiveInk
    ctx.lineWidth = 1.25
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
    drawTag(ctx, box, light ? 'rgba(255, 255, 255, 0.92)' : 'rgba(12, 18, 29, 0.88)', light ? 'rgba(15, 23, 42, 0.14)' : 'rgba(148, 163, 184, 0.24)', 5)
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
