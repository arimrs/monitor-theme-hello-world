import { execFileSync, spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright-core'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const configured = process.env.HELLO_WORLD_PREVIEW_URL
const url = configured || 'http://127.0.0.1:4175'
const vite = configured
  ? undefined
  : spawn(
      process.execPath,
      [
        resolve('node_modules/vite/bin/vite.js'),
        'preview',
        '--host',
        '127.0.0.1',
        '--port',
        '4175',
        '--strictPort',
      ],
      {
        stdio: 'inherit',
        env: { ...process.env, MONITOR_HUB: process.env.MONITOR_HUB || 'https://seek.sakurado.top' },
      },
    )
let browser
try {
  for (let attempt = 0; !configured && attempt < 50; attempt++) {
    if (vite.exitCode !== null) throw new Error('Vite 预览服务启动失败')
    if (
      await fetch(url)
        .then((response) => response.ok)
        .catch(() => false)
    )
      break
    await setTimeout(150)
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(),
    args: ['--no-sandbox'],
  })
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.locator('.node-card, .fleet-table tbody tr').first().waitFor({ timeout: 20_000 })
  await page.waitForFunction(
    () => {
      const stage = document.querySelector('.globe')
      return (
        stage && !stage.textContent.includes('正在读取互测数据') && !document.querySelector('.notice.error-notice')
      )
    },
    undefined,
    { timeout: 25_000 },
  )
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: 'preview.png', animations: 'disabled' })
  if (errors.length) throw new Error(errors.join('\n'))
  console.log('已写入 1280×800 preview.png')
} finally {
  await browser?.close()
  vite?.kill('SIGTERM')
}
