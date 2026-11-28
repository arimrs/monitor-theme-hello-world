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

// Inverse orthographic projection. The surface cache reuses this lighting pass while packets move.
export function shadedEarth(texture: ImageData, lon: number, lat: number, diameter: number) {
  const canvas = document.createElement('canvas')
  const size = Math.min(640, Math.max(1, Math.ceil(diameter)))
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!,
    pixels = ctx.createImageData(size, size)
  const rad = Math.PI / 180,
    sin = Math.sin(lat * rad),
    cos = Math.cos(lat * rad)
  for (let y = 0; y < size; y++) {
    const north = 1 - (2 * (y + 0.5)) / size
    for (let x = 0; x < size; x++) {
      const east = (2 * (x + 0.5)) / size - 1,
        depth = 1 - north * north - east * east
      if (depth <= 0) continue
      const front = Math.sqrt(depth)
      const latitude = Math.asin(Math.max(-1, Math.min(1, north * cos + front * sin)))
      const longitude = lon * rad + Math.atan2(east, front * cos - north * sin)
      const u = Math.floor(((longitude / (2 * Math.PI) + 1.5) % 1) * texture.width)
      const v = Math.min(texture.height - 1, Math.floor((0.5 - latitude / Math.PI) * texture.height))
      const source = (v * texture.width + u) * 4,
        target = (y * size + x) * 4
      const sun = -0.68 * east + 0.47 * north + 0.43 * front
      const diffuse = 0.23 + 0.91 * Math.max(0, Math.min(1, sun * 2.4 + 0.19))
      pixels.data[target] = texture.data[source] * diffuse
      pixels.data[target + 1] = texture.data[source + 1] * diffuse + 4
      pixels.data[target + 2] = texture.data[source + 2] * diffuse + 12
      pixels.data[target + 3] = 255
    }
  }
  ctx.putImageData(pixels, 0, 0)
  return canvas
}
