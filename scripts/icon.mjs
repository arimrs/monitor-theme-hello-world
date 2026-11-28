import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const convert = (args, input) =>
  execFileSync('convert', args, { input, stdio: [input ? 'pipe' : 'ignore', 'ignore', 'inherit'] })
convert([
  '-background',
  'none',
  '-density',
  '280',
  'public/favicon.svg',
  '-resize',
  '128x128',
  '-background',
  '#15162b',
  '-alpha',
  'remove',
  '-alpha',
  'off',
  '-gravity',
  'center',
  '-extent',
  '180x180',
  '-strip',
  'PNG24:public/apple-touch-icon.png',
])

// Generate the preset gallery from original procedural glass gradients.
mkdirSync('public/backgrounds', { recursive: true })
const width = 1000
const height = 560
const presets = {
  prism: [
    [23, 17, 51],
    [108, 57, 190],
    [60, 98, 159],
    [171, 97, 174],
  ],
  glacier: [
    [159, 180, 222],
    [224, 214, 245],
    [103, 170, 217],
    [241, 205, 237],
  ],
  emerald: [
    [11, 34, 50],
    [30, 131, 123],
    [45, 68, 137],
    [81, 171, 162],
  ],
}
for (const [name, [base, a, b, c]] of Object.entries(presets)) {
  const pixels = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = x / width
      const v = y / height
      const wave = 0.6 - 0.32 * Math.sin(u * 2.8 + 0.27) + 0.045 * Math.sin(u * 8 + v * 8)
      const ridge = v - wave
      const glows = [
        Math.exp(-((u - 0.65) ** 2 * 5 + (v - 0.19) ** 2 * 10)) * 0.67,
        Math.exp(-((u - 0.87) ** 2 * 6 + (v - 0.72) ** 2 * 12)) * 0.71,
        Math.exp(-ridge * ridge * 66) * (0.23 + 0.32 * Math.sin(u * 2.8) ** 2),
      ]
      const shimmer = Math.cos(ridge * 93) * Math.exp(-ridge * ridge * 220) * 3.8
      const grain = ((((x + y * 73) * 1699) % 101) / 101 - 0.5) * 2.2
      for (let i = 0; i < 3; i++) {
        const value =
          base[i] + [a, b, c].reduce((sum, tint, j) => sum + (tint[i] - base[i]) * glows[j], 0) + shimmer + grain
        pixels[(y * width + x) * 3 + i] = Math.round(Math.max(0, Math.min(255, value)))
      }
    }
  convert(
    ['-size', `${width}x${height}`, '-depth', '8', 'rgb:-', '-quality', '86', `public/backgrounds/${name}.webp`],
    pixels,
  )
}
