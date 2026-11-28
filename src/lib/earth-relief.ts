// NASA Blue Marble shaded relief, equirectangular, via NASA GIBS.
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
  size: number
  count: number
  offset: Uint32Array
  east: Float32Array
  north: Float32Array
  front: Float32Array
  diffuse: Float32Array
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  pixels: ImageData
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
      const sun = -0.68 * east + 0.47 * north + 0.43 * front
      const diffuse = 0.50 + 0.66 * Math.max(0, Math.min(1, sun * 2.1 + 0.32))
      tmpOffset[count] = (row + x) << 2
      tmpEast[count] = east
      tmpNorth[count] = north
      tmpFront[count] = front
      tmpDiffuse[count] = diffuse
      count++
    }
  }
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const pixels = ctx.createImageData(size, size)
  const lut: SphereLut = {
    size,
    count,
    offset: tmpOffset.slice(0, count),
    east: tmpEast.slice(0, count),
    north: tmpNorth.slice(0, count),
    front: tmpFront.slice(0, count),
    diffuse: tmpDiffuse.slice(0, count),
    canvas,
    ctx,
    pixels,
  }
  lutCache.set(size, lut)
  return lut
}

// Inverse orthographic projection using a cached per-size sphere LUT and pooled canvas
// so dragging and inertial glide sustain locked 60Hz+ frame rates.
export function shadedEarth(texture: ImageData, lon: number, lat: number, diameter: number, interactive = false) {
  const target = interactive
    ? Math.min(192, Math.max(96, Math.round(diameter * 0.42)))
    : Math.min(480, Math.max(120, Math.ceil(diameter)))
  // Quantize size to multiples of 16 to maximize LUT/canvas reuse across zoom steps.
  const size = Math.max(64, Math.round(target / 16) * 16)
  const lut = getSphereLut(size)
  const { count, offset, east, north, front, diffuse, canvas, ctx, pixels } = lut
  const dst = pixels.data
  const src = texture.data
  const texW = texture.width
  const texH = texture.height
  const texHMax = texH - 1

  const rad = Math.PI / 180
  const lonRad = lon * rad
  const sin = Math.sin(lat * rad)
  const cos = Math.cos(lat * rad)
  const invTwoPi = 1 / (Math.PI * 2)
  const invPi = 1 / Math.PI

  for (let i = 0; i < count; i++) {
    const e = east[i]
    const n = north[i]
    const f = front[i]
    let sinLat = n * cos + f * sin
    if (sinLat > 1) sinLat = 1
    else if (sinLat < -1) sinLat = -1
    const latitude = Math.asin(sinLat)
    const longitude = lonRad + Math.atan2(e, f * cos - n * sin)
    let uNorm = (longitude * invTwoPi + 1.5) % 1
    if (uNorm < 0) uNorm += 1
    const u = (uNorm * texW) | 0
    let v = ((0.5 - latitude * invPi) * texH) | 0
    if (v > texHMax) v = texHMax
    else if (v < 0) v = 0
    const sIdx = (v * texW + u) << 2
    const dIdx = offset[i]
    const shade = diffuse[i]
    dst[dIdx] = src[sIdx] * shade
    dst[dIdx + 1] = src[sIdx + 1] * shade + 4
    dst[dIdx + 2] = src[sIdx + 2] * shade + 12
    dst[dIdx + 3] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  return canvas
}
