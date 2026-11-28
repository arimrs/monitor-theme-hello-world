import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const qa = resolve(process.argv[2] ?? 'qa')
mkdirSync(qa, { recursive: true })
const locations = [
  ['Nimbus Relay', 'NL', 'Amsterdam', 52.37, 4.9],
  ['Kite Relay', 'JP', 'Tokyo', 35.68, 139.69],
  ['Orchid Relay', 'US', 'San Jose', 37.34, -121.89],
  ['Juniper Relay', 'SG', 'Singapore', 1.35, 103.82],
  ['Marble Relay', 'HK', 'Hong Kong', 22.32, 114.17],
  ['Cinder Relay', 'DE', 'Frankfurt', 50.11, 8.68],
]
const GiB = 1024 ** 3
const snapshotTime = Math.floor(Date.now() / 60_000) * 60
const metrics = locations.map((_, index) => ({
  cpu: 12.9 + index * 7.4, mem_used: (1.4 + index * 0.6) * GiB, mem_total: 8 * GiB,
  disk_used: (21 + 4 * index) * GiB, disk_total: 120 * GiB,
  net_rx: 1_150_000 + index * 457_000, net_tx: 382_000 + 98_000 * index,
  uptime: 729_419 + index * 66_600, tcp: 19 + index * 3, udp: 3 + index,
}))
const date = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
const nodes = locations.map(([name, country], index) => ({
  id: 8 + index, name, country, public: true, online: index !== locations.length - 1,
  group: index < 3 ? 'Edge' : 'Transit', metrics: metrics[index],
  os: 'Debian 12', cpu_name: 'Virtual CPU', cpu_cores: 4, arch: 'x86_64', virt: 'KVM',
  last_seen_ago: index === locations.length - 1 ? 270 : 0,
  public_remark: 'Fictional telemetry sample',
  billing_cycle: 'monthly', expires_at: date(4 + index * 3), expires_in: 4 + index * 3,
  price: 18 + index * 3, currency: 'USD',
  month_rx: (88 + index * 32) * GiB, month_tx: (41 + index * 13) * GiB,
  total_rx: (510 + index * 91) * GiB, total_tx: (309 + index * 42) * GiB,
  traffic_limit: 1024 * GiB,
}))
const meta = Object.fromEntries(locations.map(([, , city, lat, lng], index) =>
  [nodes[index].id, { city, lat, lng, asn: 'AS' + (64512 + index), asnOrg: 'Fictional Transit' }],
))
let site = { themeMode: 'dark', nodeMetaJson: JSON.stringify(meta), exchangeRatesJson: '{"USD":7.15}' }
const routeRtt = [
  [0, 237, 149, 194, 208, 12], [236, 0, 111, 66, 52, 228], [150, 113, 0, 174, 155, 161],
  [193, 65, 172, 0, 28, 187], [211, 54, 153, 29, 0, 198],
]
const probes = Object.fromEntries([
  ['101', 'CT · Example Backbone'], ['102', 'CU · Example Backbone'], ['103', 'CM · Example Backbone'],
  ...nodes.map(({ id }) => [String(id), '[MESH] dst:' + id]),
])
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.webp': 'image/webp' }
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname
  const file = !extname(pathname) ? 'dist/index.html' : join('dist', pathname)
  try {
    const bytes = await readFile(file)
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(bytes)
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise((done, fail) => server.listen(0, '127.0.0.1', done).once('error', fail))
const origin = 'http://127.0.0.1:' + server.address().port
const desktop = { width: 1280, height: 800 }
const mobile = { width: 390, height: 844 }
const errors = []
let browser
let mode = 'success'
let lastTask

function history(id) {
  const index = id - 8
  const tasks = Object.keys(probes).filter((id) => Number(id) !== index + 8)
  return {
    step: 60,
    probes,
    ping: tasks.flatMap((id, task) =>
      Array.from({ length: 60 }, (_, sample) => {
        const baseline = routeRtt[index]?.[Number(id) - 8] ?? (21 + task * 18 + index * 4)
        return {
          task_id: Number(id), ts: snapshotTime - (59 - sample) * 60,
          latency: Number((baseline + Math.sin(sample * 1.2 + task) * (index + 1.8) + 0.7).toFixed(2)),
          loss: sample % 19 === 0 ? 5 : 0,
        }
      }),
    ),
    loss: Object.fromEntries(tasks.map((id) => [id, id === '103' ? 2 : 0])),
    metrics: Array.from({ length: 45 }, (_, i) => ({
      ...metrics[index], ts: snapshotTime - (44 - i) * 60, cpu: (metrics[index]?.cpu ?? 4) + Math.sin(i) * 2,
    })),
  }
}

async function fixture({ admin = false, touch = false } = {}) {
  const context = await browser.newContext({
    viewport: touch ? mobile : desktop, deviceScaleFactor: 1, reducedMotion: 'no-preference',
    hasTouch: touch, isMobile: touch, permissions: ['clipboard-read', 'clipboard-write'],
  })
  await context.routeWebSocket('**/api/ws*', (ws) => ws.send(JSON.stringify({ nodes })))
  await context.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) {
      errors.push('Unexpected external request ' + url.origin)
      return route.abort()
    }
    const path = url.pathname
    if (!path.startsWith('/api/')) return route.continue()
    if (path === '/api/me') return route.fulfill({ json: { authed: admin, site_name: 'Hello World Demo', public_page: true, history_days: 7 } })
    if (path === '/api/nodes') return route.fulfill({ json: { admin, nodes } })
    if (path === '/api/ping-tasks') return route.fulfill({ json: { tasks: [] } })
    if (path === '/api/themes/hello-world/config') {
      if (request.method() === 'PUT') {
        assert.equal(admin, true)
        site = request.postDataJSON()
        return route.fulfill({ json: { ok: true } })
      }
      return route.fulfill({ json: site })
    }
    const nodeId = /^\/api\/nodes\/(\d+)\/metrics$/.exec(path)?.[1]
    if (nodeId) return route.fulfill({ json: history(Number(nodeId)) })
    if (path === '/api/lg/run') {
      lastTask = request.postDataJSON()
      if (mode === 'cancel') {
        await delay(650)
        return route.fulfill({ json: { error: 'Canceled request' }, status: 422 }).catch(() => {})
      }
      if (mode === 'network') return route.abort('failed')
      if (mode !== 'success') return route.fulfill({ status: mode, body: 'Static preview' })
      const tcp = lastTask.task === 'tcping'
      return route.fulfill({ json: {
        ...lastTask, ok: true, durationMs: tcp ? 412 : 3028, exitCode: 0,
        command: tcp ? 'tcping 192.0.2.18 ' + lastTask.port : 'ping -4 -n -c 4 -W 2 192.0.2.18',
        output: tcp
          ? '1: connected in 12.46 ms\n2: connected in 12.28 ms\n3: connected in 12.33 ms\n4: connected in 12.51 ms\n\n4/4 TCP connections succeeded.'
          : 'PING edge.example (192.0.2.18) 56(84) bytes of data.\n64 bytes from 192.0.2.18: icmp_seq=1 ttl=56 time=12.46 ms\n64 bytes from 192.0.2.18: icmp_seq=2 ttl=56 time=12.28 ms\n64 bytes from 192.0.2.18: icmp_seq=3 ttl=56 time=12.33 ms\n64 bytes from 192.0.2.18: icmp_seq=4 ttl=56 time=12.51 ms\n\n--- edge.example ping statistics ---\n4 packets transmitted, 4 received, 0% packet loss',
      } })
    }
    errors.push('Unmocked route ' + path)
    return route.fulfill({ status: 404 })
  })
  await context.addInitScript(({ guest }) => {
    if (guest) {
      localStorage.setItem('hello-world:prefs', JSON.stringify({ publicShowFinance: true, publicShowExpiry: true }))
      localStorage.setItem('hello-world:last-site', JSON.stringify({ publicShowFinance: true, publicShowExpiry: true }))
    }
    // Measure coordinates and radius passed to Chromium's real canvas drawing calls.
    const sample = window.globeSample = { radius: 0, frame: 0, frames: [], tick: 0 }
    const requestFrame = window.requestAnimationFrame
    window.requestAnimationFrame = (callback) => requestFrame((time) => {
      sample.tick = time
      callback(time)
    })
    const { arc, clearRect } = CanvasRenderingContext2D.prototype
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.matches('.globe canvas')) sample.frame++
      return clearRect.apply(this, args)
    }
    CanvasRenderingContext2D.prototype.arc = function (...args) {
      const [x, y, radius, start, end] = args
      if (!this.canvas.isConnected && radius > 30 && start === 0 && end === Math.PI * 2) sample.radius = radius
      if (radius === 2.7 && this.canvas.matches('.globe canvas') && sample.frames.at(-1)?.frame !== sample.frame) {
        sample.frames.push({ x, y, time: sample.tick, frame: sample.frame, radius: sample.radius })
        if (sample.frames.length > 300) sample.frames.shift()
      }
      return arc.apply(this, args)
    }
  }, { guest: !admin })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    // Chromium itself reports intentionally mocked HTTP/network failures in DevTools.
    if (message.type() === 'error' && !(message.text().startsWith('Failed to load resource') && mode !== 'success'))
      errors.push(message.text())
  })
  return { context, page }
}

const billingLabels = /总剩余价值|月均摊|周期消耗|推算续费|天后到期|剩余价值/
async function checkWidth(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  const labels = await page.locator('.geo-label:visible').evaluateAll((items) =>
    items.map((item) => ({
      text: item.textContent,
      fits: item.clientWidth > 0 && (item.scrollWidth <= item.clientWidth + 1 ||
        (getComputedStyle(item).textOverflow === 'ellipsis' && getComputedStyle(item).whiteSpace === 'nowrap')),
    })),
  )
  assert.ok(labels.length && labels.every((item) => item.fits), JSON.stringify(labels))
}
async function openFleet(page) {
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.node-card').first().waitFor()
  await page.locator('.deck-live').getByText('实时', { exact: true }).waitFor()
  await page.locator('.globe').getByText('正在读取互测数据…').waitFor({ state: 'hidden' })
  await page.evaluate(() => document.fonts.ready)
}
const capture = (page, path) => page.screenshot({ path, animations: 'disabled' })
async function captureFleetRow(page, path) {
  const card = await page.locator('.node-card').first().boundingBox()
  await page.setViewportSize({ ...desktop, height: Math.ceil(card.y + card.height + 9) })
  await capture(page, path)
}
const runButton = (page) => page.getByRole('button', { name: '执行任务 / Run' })
const targetInput = (page) => page.locator('.lg-live').getByLabel('目标 IP 或域名')
const sample = (page) => page.evaluate(() => window.globeSample.frames.at(-1))
const waitForRadius = (page, radius) =>
  page.waitForFunction((minimum) => window.globeSample.radius > minimum, radius)

try {
  const installedChrome = process.platform === 'win32' && process.env.ProgramFiles
    ? join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe') : ''
  const executable = process.env.CHROMIUM_BIN || [chromium.executablePath(), installedChrome].find((path) => existsSync(path))
    || execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim()
  browser = await chromium.launch({ executablePath: executable, args: ['--no-sandbox'] })
  const { context: guestContext, page: guest } = await fixture()
  await openFleet(guest)
  assert.equal(await guest.getByText(billingLabels).count(), 0)
  assert.deepEqual(await guest.getByLabel('节点排序').locator('option[value=value], option[value=expiry]').count(), 0)
  await guest.getByText('Amsterdam, Netherlands', { exact: true }).waitFor()
  await guest.getByText('Tokyo, Japan', { exact: true }).waitFor()
  await guest.getByText('San Jose, United States', { exact: true }).waitFor()
  await checkWidth(guest)
  await capture(guest, 'preview.png')
  await captureFleetRow(guest, join(qa, 'guest-hidden-finance.png'))
  await guest.setViewportSize(desktop)
  const [snapshot] = await Promise.all([
    guest.waitForEvent('download'), guest.getByRole('button', { name: '导出 JSON 快照' }).click(),
  ])
  const exported = JSON.parse(await readFile(await snapshot.path(), 'utf8'))
  assert.ok(exported.nodes.every((node) => !Object.hasOwn(node, 'finance')))
  await guest.getByRole('button', { name: '表格视图' }).click()
  await guest.locator('.fleet-table .geo-label').first().waitFor()
  assert.equal(await guest.locator('.fleet-table').getByText(billingLabels).count(), 0)
  await checkWidth(guest)
  await guest.getByRole('button', { name: '卡片视图' }).click()
  await guest.getByLabel('对比 Nimbus Relay').check()
  await guest.getByLabel('对比 Kite Relay').check()
  await guest.getByRole('button', { name: /^对比 ·/ }).click()
  await guest.locator('.compare-table').waitFor()
  assert.equal(await guest.locator('.compare-table').getByText(billingLabels).count(), 0)
  await guest.getByRole('button', { name: '关闭', exact: true }).click()
  await guest.getByRole('button', { name: '主题工坊' }).click()
  await guest.getByRole('button', { name: '流量与续费校准' }).click()
  assert.equal(await guest.getByText(/对访客显示|显示总览资产卡片|价格 \/ 到期/).count(), 0)
  await guest.getByRole('button', { name: '关闭', exact: true }).click()
  await guest.goto(origin + '/node/8')
  await guest.locator('.node-detail .geo-label').getByText('Amsterdam, Netherlands').waitFor()
  assert.equal(await guest.locator('.detail-billing').count(), 0)
  await checkWidth(guest)
  await openFleet(guest)

  const globe = guest.locator('.globe canvas')
  await globe.scrollIntoViewIfNeeded()
  const box = await globe.boundingBox()
  await waitForRadius(guest, 50)
  const initialView = await sample(guest)
  const initial = initialView.radius
  await guest.mouse.move(box.x + initialView.x, box.y + initialView.y)
  await guest.locator('.globe-tooltip').getByText('Amsterdam, Netherlands', { exact: true }).waitFor()
  await checkWidth(guest)
  await guest.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const scrollBeforeWheel = await guest.evaluate(() => scrollY)
  await guest.mouse.wheel(0, -180)
  await waitForRadius(guest, initial * 1.16)
  const zoomFrames = await guest.evaluate((time) => window.globeSample.frames.filter((frame) => frame.time > time), initialView.time)
  assert.ok(new Set(zoomFrames.map((frame) => frame.radius).filter((radius) => radius > initial)).size > 3)
  assert.equal(await guest.evaluate(() => scrollY), scrollBeforeWheel)
  await guest.getByRole('button', { name: '重置视角' }).click()
  await guest.waitForFunction((original) => Math.abs(window.globeSample.radius - original) < 0.5, initial)
  await guest.getByLabel('定位节点').selectOption('8')
  await guest.locator('.pin-banner').waitFor()
  const rotate = guest.getByRole('button', { name: '自动旋转' })
  await rotate.click()
  await guest.locator('.pin-banner').waitFor({ state: 'hidden' })
  assert.equal(await rotate.getAttribute('aria-pressed'), 'true')
  assert.equal(await guest.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), false)
  const start = (await sample(guest)).time
  await guest.waitForFunction((time) => window.globeSample.frames.at(-1).time > time + 400, start)
  const frames = await guest.evaluate((time) => window.globeSample.frames.filter((frame) => frame.time > time), start)
  const steps = frames.slice(1).map((frame, index) => frame.time - frames[index].time).sort((a, b) => a - b)
  const median = steps[Math.floor(steps.length / 2)]
  const deltas = frames.slice(1).map((frame, index) => frame.x - frames[index].x)
  assert.ok(deltas.length >= 20 && deltas.every((step) => step < -0.02), JSON.stringify(deltas))
  assert.ok(median <= 19, 'Expected at least 60 Hz-class drawing, was ' + median + ' ms per frame')
  const radians = Math.PI / 180
  const longitude = ({ x, radius }) => locations[0][4] -
    Math.asin((x - box.width / 2) / (radius * Math.cos(locations[0][3] * radians))) / radians
  const degreesPerSecond = (longitude(frames.at(-1)) - longitude(frames[0])) * 1000 /
    (frames.at(-1).time - frames[0].time)
  assert.ok(Math.abs(degreesPerSecond - 9) < 0.4, 'Rendered rotation was ' + degreesPerSecond + '°/s')
  await rotate.click()
  console.log(`Chromium auto-rotate rendered ${degreesPerSecond.toFixed(1)}°/s across ${frames.length} frames (median ${median.toFixed(1)} ms/frame).`)
  await guest.getByRole('button', { name: '2D 互联地图' }).click()
  await guest.locator('.detour-pill').waitFor()
  await guest.evaluate(() => scrollTo(0, 0))
  await capture(guest, 'docs/preview-2d.png')

  await guest.goto(origin + '/lg?node=8')
  await targetInput(guest).fill('127.0.0.1')
  assert.equal(await runButton(guest).isDisabled(), true)
  await targetInput(guest).fill('edge.example')
  await guest.getByRole('button', { name: 'TCPing', exact: true }).click()
  const port = guest.getByLabel('端口', { exact: true })
  assert.equal(await port.inputValue(), '443')
  await port.fill('65536')
  assert.equal(await runButton(guest).isDisabled(), true)
  await port.fill('')
  await runButton(guest).click()
  await guest.getByLabel('任务输出').getByText('4/4 TCP connections succeeded.', { exact: false }).waitFor()
  assert.deepEqual(lastTask, { nodeId: 8, task: 'tcping', target: 'edge.example', port: 443 })
  await guest.getByRole('button', { name: '复制输出 / Copy Output' }).click()
  await guest.getByText('已复制', { exact: true }).waitFor()
  assert.match(await guest.evaluate(() => navigator.clipboard.readText()), /4\/4 TCP/)
  mode = 'cancel'
  await runButton(guest).click()
  await guest.getByRole('button', { name: '取消', exact: true }).click()
  await guest.getByText('已取消等待任务结果。').waitFor()
  mode = 'success'
  await guest.getByRole('button', { name: 'Ping', exact: true }).click()
  await runButton(guest).click()
  await guest.getByLabel('任务输出').getByText('0% packet loss', { exact: false }).waitFor()
  await capture(guest, join(qa, 'looking-glass-tasks.png'))
  for (const fallback of [404, 501, 'network']) {
    mode = fallback
    await runButton(guest).click()
    const notice = guest.locator('.lg-live-notice')
    await notice.getByText('/api/lg/run', { exact: true }).waitFor()
    await notice.getByRole('button', { name: 'Hub 实测探针列表' }).click()
    await guest.getByRole('heading', { name: 'Hub 实测探针列表' }).waitFor()
    await notice.getByRole('button', { name: '访客 HTTP 测速' }).click()
    await guest.getByRole('heading', { name: '访客 HTTP 测速' }).waitFor()
    await notice.getByRole('button', { name: '命令生成器' }).click()
    await guest.getByRole('heading', { name: '命令生成器' }).waitFor()
  }
  mode = 'success'
  await guest.reload()
  await guest.getByText('最近任务 (2/5)').waitFor()

  const { context: adminContext, page: admin } = await fixture({ admin: true })
  await openFleet(admin)
  await admin.getByText('总剩余价值', { exact: true }).waitFor()
  await admin.locator('.node-card .finance-dates').first().waitFor()
  await captureFleetRow(admin, join(qa, 'admin-visible-finance.png'))
  await admin.getByRole('button', { name: '自动旋转' }).click()
  assert.equal(await admin.getByRole('button', { name: '自动旋转' }).getAttribute('aria-pressed'), 'true')
  await admin.getByRole('button', { name: '自动旋转' }).click()
  await admin.getByRole('button', { name: '主题工坊' }).click()
  await admin.getByRole('button', { name: '流量与续费校准' }).click()
  await admin.getByLabel(/显示总览资产卡片/).waitFor()
  await admin.getByLabel(/对访客显示剩余价值与价格/).check()
  await admin.getByRole('button', { name: '保存到站点配置 (Hub)' }).click()
  await admin.getByText('已保存到站点配置').waitFor()
  await openFleet(guest)
  await guest.getByText('总剩余价值', { exact: true }).waitFor()
  assert.equal(await guest.locator('.finance-dates').count(), 0)
  await admin.getByLabel(/对访客显示剩余价值与价格/).uncheck()
  await admin.getByLabel(/对访客显示到期与剩余时间/).check()
  await admin.getByRole('button', { name: '保存到站点配置 (Hub)' }).click()
  await admin.getByText('已保存到站点配置').waitFor()
  await openFleet(guest)
  await guest.getByText('临期', { exact: true }).waitFor()
  assert.equal(await guest.locator('.finance-price > span:first-child:not(.chip)').count(), 0)
  assert.equal(await guest.getByText('总剩余价值', { exact: true }).count(), 0)
  await admin.getByLabel(/对访客显示到期与剩余时间/).uncheck()
  await admin.getByRole('button', { name: '保存到站点配置 (Hub)' }).click()
  await admin.getByText('已保存到站点配置').waitFor()
  await adminContext.close()
  await guestContext.close()

  const { context: mobileContext, page: phone } = await fixture({ touch: true })
  await openFleet(phone)
  await checkWidth(phone)
  await phone.setViewportSize({ ...mobile, height: 1330 })
  await capture(phone, 'docs/mobile.png')
  await phone.setViewportSize(mobile)
  const touchGlobe = phone.locator('.globe canvas')
  await touchGlobe.scrollIntoViewIfNeeded()
  const touchBox = await touchGlobe.boundingBox()
  await waitForRadius(phone, 40)
  const touchInitial = (await sample(phone)).radius
  const cdp = await mobileContext.newCDPSession(phone)
  const x = Math.round(touchBox.x + touchBox.width / 2)
  const y = Math.round(touchBox.y + touchBox.height * 0.55)
  const finger = (id, clientX) => ({ x: clientX, y, id })
  const scrollBeforePinch = await phone.evaluate(() => scrollY)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger(1, x - 35), finger(2, x + 35)] })
  for (const offset of [40, 46, 52, 58]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [finger(1, x - offset), finger(2, x + offset)] })
    await delay(18)
  }
  await waitForRadius(phone, touchInitial * 1.51)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  assert.ok(Math.abs((await sample(phone)).radius / touchInitial - 116 / 70) < 0.03)
  assert.equal(await phone.evaluate(() => scrollY), scrollBeforePinch)
  await phone.getByRole('button', { name: '重置视角' }).click()
  await phone.getByLabel('定位节点').selectOption('8')
  await phone.locator('.peering-card').getByRole('button', { name: /Kite Relay/ }).click()
  await phone.locator('.pair-locations').getByText(/Tokyo, Japan/).waitFor()
  await checkWidth(phone)
  await phone.getByRole('button', { name: '表格视图' }).click()
  await phone.locator('.fleet-table .geo-label').first().waitFor()
  await checkWidth(phone)
  await phone.goto(origin + '/node/10')
  await phone.locator('.node-detail .geo-label').getByText('San Jose, United States').waitFor()
  await checkWidth(phone)
  await phone.goto(origin + '/lg?node=9')
  await phone.locator('.lg-identity .geo-label').getByText('Tokyo, Japan').waitFor()
  await checkWidth(phone)
  await mobileContext.close()
  assert.deepEqual(errors, [])
  console.log('Chromium mock QA passed for billing, locations, Looking Glass, wheel, pinch and auto-rotate.')
} finally {
  await browser?.close()
  server.close()
}
