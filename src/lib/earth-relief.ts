// NASA Blue Marble Next Generation with Topography and Bathymetry, December 2004.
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
  const { count, offset, diffuse, canvas, ctx, pixels } = lut
  const { u, top, bottom, weight } = textureLut(lut, texture, lat)
  const dst = pixels.data
  const src = texture.data
  const texW = texture.width
  const shift = (lon / 360) * texW
  for (let i = 0; i < count; i++) {
    const sample = u[i] + shift
    const left = Math.floor(sample)
    const x = sample - left
    const u0 = left < 0 ? left + texW : left >= texW ? left - texW : left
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
    dst[dIdx] = bilinear(src, tl, tr, bl, br, x, y) * shade
    dst[dIdx + 1] = bilinear(src, tl + 1, tr + 1, bl + 1, br + 1, x, y) * shade + 4
    dst[dIdx + 2] = bilinear(src, tl + 2, tr + 2, bl + 2, br + 2, x, y) * shade + 12
    dst[dIdx + 3] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  return canvas
}
