// NASA Blue Marble + Natural Earth 1:50m shaded relief and bathymetry (4096x2048), public domain.
let relief: Promise<ImageData> | undefined
export function loadEarthRelief() {
  if (!relief) {
    const image = new Image()
    image.src = new URL('../data/earth-relief.webp', import.meta.url).href
    relief = image
      .decode()
      .then(() => {
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, 0, 0)
        return ctx.getImageData(0, 0, canvas.width, canvas.height)
      })
      .catch((error) => {
        relief = undefined
        throw error
      })
  }
  return relief
}

type SphereLut = {
  count: number
  offset: Uint32Array
  east: Float32Array
  north: Float32Array
  front: Float32Array
  diffuse: Float32Array
  limb: Float32Array
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  pixels: ImageData
  texture?: TextureLut
}

type TextureLut = {
  image: ImageData
  lat: number
  u: Float32Array
  top: Uint32Array
  bottom: Uint32Array
  weight: Float32Array
}

export type EarthPatch = {
  canvas: HTMLCanvasElement
  dx: number
  dy: number
  dw: number
  dh: number
}

const lutCache = new Map<number, SphereLut>()

function getSphereLut(size: number): SphereLut {
  const existing = lutCache.get(size)
  if (existing) return existing
  if (lutCache.size >= 4) {
    const oldest = lutCache.keys().next().value
    if (oldest !== undefined) lutCache.delete(oldest)
  }
  const maxCount = size * size
  const tmpOffset = new Uint32Array(maxCount)
  const tmpEast = new Float32Array(maxCount)
  const tmpNorth = new Float32Array(maxCount)
  const tmpFront = new Float32Array(maxCount)
  const tmpDiffuse = new Float32Array(maxCount)
  const tmpLimb = new Float32Array(maxCount)
  let count = 0
  const invHalf = 2 / size
  for (let y = 0; y < size; y++) {
    const north = 1 - (y + 0.5) * invHalf
    const northSq = north * north
    const row = y * size
    for (let x = 0; x < size; x++) {
      const east = (x + 0.5) * invHalf - 1
      const depth = 1 - northSq - east * east
      if (depth <= 0) continue
      const front = Math.sqrt(depth)
      const sun = -0.58 * east + 0.44 * north + 0.68 * front
      const diffuse = 0.58 + 0.54 * Math.max(0, Math.min(1, sun * 1.45 + 0.16))
      const edge = 1 - front
      const limb = edge * edge * edge
      tmpOffset[count] = (row + x) << 2
      tmpEast[count] = east
      tmpNorth[count] = north
      tmpFront[count] = front
      tmpDiffuse[count] = diffuse
      tmpLimb[count] = limb
      count++
    }
  }
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const pixels = ctx.createImageData(size, size)
  const lut: SphereLut = {
    count,
    offset: tmpOffset.slice(0, count),
    east: tmpEast.slice(0, count),
    north: tmpNorth.slice(0, count),
    front: tmpFront.slice(0, count),
    diffuse: tmpDiffuse.slice(0, count),
    limb: tmpLimb.slice(0, count),
    canvas,
    ctx,
    pixels,
  }
  lutCache.set(size, lut)
  return lut
}

export function preloadEarthRelief() {
  void loadEarthRelief().then(() => {
    const warm = () => {
      getSphereLut(320)
      getSphereLut(720)
    }
    if ('requestIdleCallback' in window) window.requestIdleCallback(warm, { timeout: 500 })
    else setTimeout(warm, 0)
  }).catch(() => {})
}

// Latitude changes the inverse projection. A spin at a fixed latitude only needs a horizontal texture offset.
function textureLut(lut: SphereLut, image: ImageData, lat: number) {
  const existing = lut.texture
  if (existing?.image === image && existing.lat === lat) return existing
  const { count, east, north, front } = lut
  const projection = existing ?? {
    image, lat,
    u: new Float32Array(count),
    top: new Uint32Array(count),
    bottom: new Uint32Array(count),
    weight: new Float32Array(count),
  }
  projection.image = image
  projection.lat = lat
  const { u, top, bottom, weight } = projection
  const rad = Math.PI / 180
  const sin = Math.sin(lat * rad)
  const cos = Math.cos(lat * rad)
  for (let i = 0; i < count; i++) {
    const n = north[i]
    const f = front[i]
    const latitude = Math.asin(Math.max(-1, Math.min(1, n * cos + f * sin)))
    const longitude = Math.atan2(east[i], f * cos - n * sin)
    u[i] = (0.5 + longitude / (2 * Math.PI)) * image.width - 0.5
    const v = Math.min(image.height - 1, Math.max(0, (0.5 - latitude / Math.PI) * image.height - 0.5))
    const v0 = Math.floor(v)
    top[i] = v0 * image.width * 4
    bottom[i] = Math.min(v0 + 1, image.height - 1) * image.width * 4
    weight[i] = v - v0
  }
  lut.texture = projection
  return projection
}

function bilinear(src: Uint8ClampedArray, tl: number, tr: number, bl: number, br: number, x: number, y: number) {
  const top = src[tl] + (src[tr] - src[tl]) * x
  const bottom = src[bl] + (src[br] - src[bl]) * x
  return top + (bottom - top) * y
}

export function shadedEarth(texture: ImageData, lon: number, lat: number, diameter: number, dpr: number, interactive = false) {
  const size = interactive
    ? Math.min(320, Math.max(192, Math.round(diameter * 0.65)))
    : Math.min(720, Math.max(256, Math.ceil(diameter * dpr)))
  const lut = getSphereLut(size)
  const { count, offset, diffuse, limb, canvas, ctx, pixels } = lut
  const { u, top, bottom, weight } = textureLut(lut, texture, lat)
  const dst = pixels.data
  const src = texture.data
  const texW = texture.width
  const shift = (lon / 360) * texW
  for (let i = 0; i < count; i++) {
    const sample = u[i] + shift
    const left = Math.floor(sample)
    const x = sample - left
    let u0 = left % texW
    if (u0 < 0) u0 += texW
    const u1 = (u0 + 1 === texW ? 0 : u0 + 1) * 4
    const row0 = top[i]
    const row1 = bottom[i]
    const tl = row0 + u0 * 4
    const tr = row0 + u1
    const bl = row1 + u0 * 4
    const br = row1 + u1
    const y = weight[i]
    const dIdx = offset[i]
    const shade = diffuse[i]
    const haze = limb[i]
    dst[dIdx] = bilinear(src, tl, tr, bl, br, x, y) * shade + haze * 28
    dst[dIdx + 1] = bilinear(src, tl + 1, tr + 1, bl + 1, br + 1, x, y) * shade + haze * 46
    dst[dIdx + 2] = bilinear(src, tl + 2, tr + 2, bl + 2, br + 2, x, y) * shade + haze * 72 + 4
    dst[dIdx + 3] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  return canvas
}

let viewportSurface: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; pixels: ImageData } | undefined

// Viewport-exact orthographic relief projection: eliminates upscaling blur at high zoom (1.3x..4.8x)
// by sampling the 4096x2048 relief texture directly at native display resolution for the visible crop.
export function shadedEarthViewport(
  texture: ImageData,
  lon: number,
  lat: number,
  cx: number,
  cy: number,
  radius: number,
  viewWidth: number,
  viewHeight: number,
  dpr: number,
  interactive = false,
): EarthPatch | null {
  if (![lon, lat, cx, cy, radius, viewWidth, viewHeight, dpr].every(Number.isFinite) ||
    radius <= 0 || viewWidth <= 0 || viewHeight <= 0 || dpr <= 0 ||
    cx + radius <= 0 || cy + radius <= 0 || cx - radius >= viewWidth || cy - radius >= viewHeight) return null
  const diameter = radius * 2
  const fitsViewport =
    cx - radius >= -2 && cy - radius >= -2 && cx + radius <= viewWidth + 2 && cy + radius <= viewHeight + 2
  if ((interactive && diameter <= 960) || (fitsViewport && diameter * dpr <= 720)) {
    return {
      canvas: shadedEarth(texture, lon, lat, diameter, dpr, interactive),
      dx: cx - radius,
      dy: cy - radius,
      dw: diameter,
      dh: diameter,
    }
  }

  const x0 = Math.max(0, Math.floor(cx - radius - 1))
  const y0 = Math.max(0, Math.floor(cy - radius - 1))
  const x1 = Math.min(Math.ceil(viewWidth), Math.ceil(cx + radius + 1))
  const y1 = Math.min(Math.ceil(viewHeight), Math.ceil(cy + radius + 1))
  const dw = x1 - x0
  const dh = y1 - y0
  if (dw <= 0 || dh <= 0) return null

  const baseScale = interactive ? 0.5 : Math.min(2, dpr)
  let pw = Math.max(1, Math.round(dw * baseScale))
  let ph = Math.max(1, Math.round(dh * baseScale))
  const maxPixels = interactive ? 115_000 : 1_650_000
  if (pw * ph > maxPixels) {
    const shrink = Math.sqrt(maxPixels / (pw * ph))
    pw = Math.max(1, Math.round(pw * shrink))
    ph = Math.max(1, Math.round(ph * shrink))
  }

  if (!viewportSurface || viewportSurface.canvas.width !== pw || viewportSurface.canvas.height !== ph) {
    const canvas = viewportSurface?.canvas ?? document.createElement('canvas')
    canvas.width = pw
    canvas.height = ph
    const ctx = canvas.getContext('2d')!
    viewportSurface = { canvas, ctx, pixels: ctx.createImageData(pw, ph) }
  }

  const { canvas, ctx, pixels } = viewportSurface
  const dst = pixels.data
  const src = texture.data
  const texW = texture.width
  const texH = texture.height
  const texHMax = texH - 1
  const rad = Math.PI / 180
  const sinLat = Math.sin(lat * rad)
  const cosLat = Math.cos(lat * rad)
  const lonShift = (lon / 360) * texW
  const invTwoPiW = texW / (2 * Math.PI)
  const invPiH = texH / Math.PI
  const halfW = texW * 0.5 - 0.5
  const halfH = texH * 0.5 - 0.5
  const stepX = dw / pw
  const stepY = dh / ph
  const invRadius = 1 / radius

  // Precompute east coordinates per column
  const eastCol = new Float32Array(pw)
  for (let px = 0; px < pw; px++) {
    eastCol[px] = (x0 + (px + 0.5) * stepX - cx) * invRadius
  }

  let dIdx = 0
  for (let py = 0; py < ph; py++) {
    const north = (cy - (y0 + (py + 0.5) * stepY)) * invRadius
    const northSq = north * north
    if (northSq >= 1) {
      for (let px = 0; px < pw; px++) {
        dst[dIdx + 3] = 0
        dIdx += 4
      }
      continue
    }
    const nCos = north * cosLat
    const nSin = north * sinLat
    const sunNorth = 0.44 * north
    for (let px = 0; px < pw; px++) {
      const east = eastCol[px]
      const depth = 1 - northSq - east * east
      if (depth <= 0) {
        dst[dIdx + 3] = 0
        dIdx += 4
        continue
      }
      const front = Math.sqrt(depth)
      const sinPhi = nCos + front * sinLat
      const latitude = Math.asin(sinPhi < -1 ? -1 : sinPhi > 1 ? 1 : sinPhi)
      const longitude = Math.atan2(east, front * cosLat - nSin)

      const sampleU = halfW + longitude * invTwoPiW + lonShift
      const left = Math.floor(sampleU)
      const fx = sampleU - left
      let u0 = left % texW
      if (u0 < 0) u0 += texW
      const u1 = (u0 + 1 === texW ? 0 : u0 + 1) * 4

      let sampleV = halfH - latitude * invPiH
      if (sampleV < 0) sampleV = 0
      else if (sampleV > texHMax) sampleV = texHMax
      const v0 = Math.floor(sampleV)
      const fy = sampleV - v0
      const row0 = v0 * texW * 4
      const row1 = (v0 < texHMax ? v0 + 1 : texHMax) * texW * 4

      const tl = row0 + u0 * 4
      const tr = row0 + u1
      const bl = row1 + u0 * 4
      const br = row1 + u1

      const sun = -0.58 * east + sunNorth + 0.68 * front
      const sunClamped = sun * 1.45 + 0.16
      const shade = 0.58 + 0.54 * (sunClamped < 0 ? 0 : sunClamped > 1 ? 1 : sunClamped)
      const edge = 1 - front
      const haze = edge * edge * edge

      dst[dIdx] = bilinear(src, tl, tr, bl, br, fx, fy) * shade + haze * 28
      dst[dIdx + 1] = bilinear(src, tl + 1, tr + 1, bl + 1, br + 1, fx, fy) * shade + haze * 46
      dst[dIdx + 2] = bilinear(src, tl + 2, tr + 2, bl + 2, br + 2, fx, fy) * shade + haze * 72 + 4
      dst[dIdx + 3] = 255
      dIdx += 4
    }
  }

  ctx.putImageData(pixels, 0, 0)
  return { canvas, dx: x0, dy: y0, dw, dh }
}
