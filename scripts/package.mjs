import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { validateManifest } from '../src/lib/schema.mjs'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const MiB = 1024 ** 2
const roots = ['dist', 'theme.json', 'preview.png']
const required = [
  'theme.json',
  'preview.png',
  'dist/index.html',
  'dist/favicon.svg',
  'dist/apple-touch-icon.png',
  'dist/licenses/Inter.txt',
  'dist/licenses/JetBrains-Mono.txt',
]

function walk(path) {
  const stats = lstatSync(path)
  if (Buffer.byteLength(path) > 4096) throw new Error(`路径太长：${path}`)
  if (stats.isDirectory()) return [path, ...readdirSync(path).flatMap((name) => walk(posix.join(path, name)))]
  if (!stats.isFile()) throw new Error(`只接受普通文件和目录：${path}`)
  if (stats.size > 8 * MiB) throw new Error(`单个文件超过 8 MiB：${path}`)
  return [path]
}

function png(path, width, height, rgbOnly = false) {
  const buffer = readFileSync(path)
  const correct =
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    buffer.readUInt32BE(16) === width &&
    buffer.readUInt32BE(20) === height
  if (!correct || (rgbOnly && buffer[25] !== 2))
    throw new Error(`${path} 必须为 ${width}×${height} ${rgbOnly ? '不透明 RGB ' : ''}PNG`)
}

const entries = roots.flatMap(walk)
if (entries.length > 2000) throw new Error('文件和目录总数超过 2000')
for (const path of required)
  if (!entries.includes(path) || !lstatSync(path).isFile()) throw new Error(`缺少文件：${path}`)
const errors = validateManifest(JSON.parse(readFileSync('theme.json', 'utf8')))
if (errors.length) throw new Error(errors.join('\n'))
png('preview.png', 1280, 800, true)
png('dist/apple-touch-icon.png', 180, 180, true)
const html = readFileSync('dist/index.html', 'utf8')
for (const name of ['/favicon.svg', '/apple-touch-icon.png']) {
  if (!html.includes(`href="${name}"`)) throw new Error(`dist/index.html 缺少固定路径 ${name}`)
}

const archive = 'theme.tar.gz'
const temporary = `.${archive}.${process.pid}`
try {
  execFileSync('tar', ['--format=ustar', '-czf', temporary, ...roots], { stdio: 'inherit' })
  const compressed = readFileSync(temporary)
  if (compressed.length >= 32 * MiB) throw new Error('压缩包超过 32 MiB')
  const uncompressed = gunzipSync(compressed, { maxOutputLength: 64 * MiB })
  if (uncompressed.length >= 64 * MiB) throw new Error('解压大小超过 64 MiB')
  const listing = execFileSync('tar', ['-tzf', temporary], { encoding: 'utf8' }).trim().split(/\r?\n/)
  if (required.some((path) => !listing.includes(path))) throw new Error('归档缺少必需的条目')
  const checksum = createHash('sha256').update(compressed).digest('hex')
  renameSync(temporary, archive)
  writeFileSync(`${archive}.sha256`, `${checksum}  ${archive}\n`)
  mkdirSync('release', { recursive: true })
  copyFileSync(archive, `release/${archive}`)
  console.log(
    `${archive}: ${entries.length} 项 · 压缩 ${compressed.length} B · 解压 ${uncompressed.length} B · SHA-256 ${checksum}`,
  )
} finally {
  rmSync(temporary, { force: true })
}
