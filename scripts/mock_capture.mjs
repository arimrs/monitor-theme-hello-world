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
  ['Beacon Relay', 'US', 'Los Angeles', 34.05, -118.24],
  ['Lumen Relay', 'US', 'New York', 40.71, -74.01],
  ['Harbor Relay', 'US', 'Newark', 40.74, -74.17],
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
const adminNodes = nodes.map((node) => ({ ...node, ipv4: `192.0.2.${node.id}` }))
const routeHops = [
  ['San Jose', 37.34, -121.89, 0],
  ['Seattle', 47.61, -122.33, 21],
  ['Chicago', 41.88, -87.63, 133],
  ['New York', 40.71, -74.01, 206],
  ['Newark', 40.74, -74.17, 230],
].map(([city, lat, lng, rtt]) => ({ city, country: 'US', lat, lng, rtt }))
let site = {
  themeMode: 'dark', nodeMetaJson: JSON.stringify(meta), exchangeRatesJson: '{"USD":7.15}',
  routeHopsJson: JSON.stringify({ '10-15': routeHops }),
}
let selectedTheme = 'hello-world'
const meshTasks = adminNodes.map(({ id, ipv4 }) => ({
  id, name: '[MESH] dst:' + id, target: ipv4 + ':443', interval: 60, auto_join: false,
  nodes: nodes.filter((node) => node.id !== id).map((node) => node.id),
}))
let nextTaskId = 1000
const routeRtt = [
  [0, 237, 149, 194, 208, 154, 91, 94, 12], [236, 0, 111, 66, 52, 108, 189, 196, 228],
  [150, 113, 0, 174, 155, 8, 72, 230, 161], [193, 65, 172, 0, 28, 180, 218, 222, 187],
  [211, 54, 153, 29, 0, 158, 204, 211, 198], [153, 108, 8, 179, 154, 0, 78, 75, 160],
  [92, 188, 74, 220, 203, 76, 0, 4, 93], [94, 192, 226, 221, 211, 75, 4, 0, 92],
]
const probes = Object.fromEntries([
  ['101', 'CT · Example Backbone'], ['102', 'CU · Example Backbone'], ['103', 'CM · Example Backbone'],
  ...nodes.map(({ id }) => [String(id), '[MESH] dst:' + id]),
])
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml',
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
await new Promise((done, fail) => server.listen(0, 'localhost', done).once('error', fail))
const origin = 'http://localhost:' + server.address().port
const subpath = '/monitor-theme-hello-world/'
const demoServer = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname
  const path = pathname.startsWith(subpath) ? pathname.slice(subpath.length) : pathname.slice(1)
  // Match static hosting: extensionless routes resolve to a directory index, with a custom 404 fallback.
  const file = join('dist-demo', extname(path) ? path : join(path, 'index.html'))
  try {
    const bytes = await readFile(file)
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(bytes)
  } catch {
    res.writeHead(404, { 'Content-Type': types['.html'] }).end(await readFile('dist-demo/404.html'))
  }
})
await new Promise((done, fail) => demoServer.listen(0, 'localhost', done).once('error', fail))
const demoOrigin = 'http://localhost:' + demoServer.address().port
const desktop = { width: 1280, height: 800 }
const mobile = { width: 390, height: 844 }
const errors = []
let browser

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
  await context.addInitScript(readGlobeRefs)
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
    if (path === '/api/nodes') return route.fulfill({ json: { admin, nodes: admin ? adminNodes : nodes } })
    if (path === '/api/themes') {
      assert.equal(admin, true)
      return route.fulfill({ json: { themes: [
        { name: 'Hello World', short: 'hello-world', selected: selectedTheme === 'hello-world' },
        { name: 'Hub Default', short: 'default', selected: selectedTheme === 'default', builtin: true },
      ] } })
    }
    if (path === '/api/settings' && request.method() === 'PUT') {
      assert.equal(admin, true)
      selectedTheme = request.postDataJSON().theme
      return route.fulfill({ json: { ok: true } })
    }
    if (path === '/api/ping-tasks') {
      assert.equal(admin, true)
      if (request.method() === 'POST') {
        const { id, base, ...fields } = request.postDataJSON()
        if (id === undefined) {
          const task = { ...fields, id: nextTaskId++ }
          meshTasks.push(task)
          return route.fulfill({ json: { id: task.id } })
        }
        const task = meshTasks.find((task) => task.id === id)
        assert.deepEqual(base, task.nodes)
        Object.assign(task, fields)
        return route.fulfill({ json: { id } })
      }
      return route.fulfill({ json: { tasks: meshTasks } })
    }
    const deleting = /^\/api\/ping-tasks\/(\d+)$/.exec(path)
    if (deleting && request.method() === 'DELETE') {
      assert.equal(admin, true)
      const index = meshTasks.findIndex(({ id }) => id === Number(deleting[1]))
      if (index < 0) return route.fulfill({ status: 404 })
      meshTasks.splice(index, 1)
      return route.fulfill({ status: 204 })
    }
    const assignment = /^\/api\/nodes\/(\d+)\/ping-tasks$/.exec(path)
    if (assignment && request.method() === 'PUT') {
      assert.equal(admin, true)
      const id = Number(assignment[1])
      const { tasks, base } = request.postDataJSON()
      assert.deepEqual(base, meshTasks.filter(({ nodes }) => nodes.includes(id)).map(({ id }) => id))
      for (const task of meshTasks) {
        task.nodes = task.nodes.filter((node) => node !== id)
        if (tasks.includes(task.id)) task.nodes.push(id)
      }
      return route.fulfill({ status: 204 })
    }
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
    const { arc, clearRect, roundRect, fillText } = CanvasRenderingContext2D.prototype
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.matches('.globe canvas')) {
        sample.frame++
        sample.labels = []
        sample.dots = []
        sample.texts = []
      }
      return clearRect.apply(this, args)
    }
    CanvasRenderingContext2D.prototype.arc = function (...args) {
      const [x, y, radius, start, end] = args
      if (!this.canvas.isConnected && radius > 30 && start === 0 && end === Math.PI * 2) sample.radius = radius
      if (this.canvas.matches('.globe canvas')) {
        if ([3, 3.5, 4.5].includes(radius)) sample.dots.push({ x, y, radius })
        if ([3, 3.5, 4.5].includes(radius) && sample.frames.at(-1)?.frame !== sample.frame) {
          sample.frames.push({ x, y, time: sample.tick, frame: sample.frame, radius: sample.radius })
          if (sample.frames.length > 300) sample.frames.shift()
        }
      }
      return arc.apply(this, args)
    }
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, width, height, ...args) {
      if (this.canvas.matches('.globe canvas')) sample.labels.push({ x, y, width, height })
      return roundRect.call(this, x, y, width, height, ...args)
    }
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (this.canvas.matches('.globe canvas')) sample.texts.push({ text, font: this.font })
      return fillText.call(this, text, ...args)
    }
  }, { guest: !admin })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error')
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
async function openFleet(page, url = origin) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.locator('.node-card').first().waitFor()
  await page.locator('.deck-live').getByText('实时', { exact: true }).waitFor()
  await page.locator('.globe').getByText('正在读取互测数据…').waitFor({ state: 'hidden' })
  await page.evaluate(() => document.fonts.ready)
}
const capture = (page, path) => page.screenshot({ path, animations: 'disabled', omitBackground: false })
const sample = (page) => page.evaluate(() => window.globeSample.frames.at(-1))
const waitForRadius = (page, radius) =>
  page.waitForFunction((minimum) => window.globeSample.radius > minimum, radius)

function readGlobeRefs() {
  // Read the mounted component's actual refs without adding instrumentation to either build.
  window.globeRefs = () => {
    const canvas = document.querySelector('.globe canvas')
    const key = canvas && Object.keys(canvas).find((name) => name.startsWith('__reactFiber$'))
    let current = key && canvas[key]
    let camera, hits
    while (current) {
      for (let hook = current.memoizedState; hook; hook = hook.next) {
        const ref = hook.memoizedState?.current
        if (ref && typeof ref === 'object') {
          if (!camera && ['lon', 'lat', 'zoom'].every((key) => Object.hasOwn(ref, key))) camera = ref
          if (Array.isArray(ref.arcs) && Array.isArray(ref.beacons)) hits = ref
        }
      }
      if (camera && hits) return { camera, hits }
      current = current.return
    }
    return { camera, hits }
  }
}

async function demoPage(reducedMotion, deviceScaleFactor = 1) {
  const context = await browser.newContext({ viewport: desktop, deviceScaleFactor, reducedMotion })
  await context.addInitScript(readGlobeRefs)
  await context.addInitScript(() => {
    window.globeFrames = []
    const { clearRect, putImageData } = CanvasRenderingContext2D.prototype
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.matches('.globe canvas')) {
        const { camera } = window.globeRefs()
        if (camera) window.globeFrames.push({ ...camera, time: document.timeline.currentTime })
        if (window.globeFrames.length > 180) window.globeFrames.shift()
      }
      return clearRect.apply(this, args)
    }
    CanvasRenderingContext2D.prototype.putImageData = function (image, ...args) {
      if (!this.canvas.isConnected && image.width === image.height) window.earthRaster = image.width
      return putImageData.call(this, image, ...args)
    }
  })
  const page = await context.newPage()
  const requests = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) errors.push(message.text())
  })
  page.on('response', (response) => {
    requests.push(response.url())
    if (!response.ok() && response.status() !== 304) errors.push(`${response.status()} ${response.url()}`)
  })
  page.on('requestfailed', (request) => errors.push(`${request.failure().errorText} ${request.url()}`))
  return { context, page, requests }
}

const camera = (page) => page.evaluate(() => ({ ...window.globeRefs().camera }))
async function checkDock(page, { mobile = false, pair = true } = {}) {
  const selectors = ['.globe', pair ? '.pair-telemetry' : '.peering-card', '.stage-top', '.stage-foot', '.telemetry-deck']
  const layout = await page.locator('.hero-split').evaluate((hero, selectors) => {
    const [globe, card, top, foot, deck] = selectors.map((selector) => hero.querySelector(selector))
    const mapBox = globe.getBoundingClientRect(), cardBox = card.getBoundingClientRect()
    const deckBox = deck.getBoundingClientRect(), heroBox = hero.getBoundingClientRect()
    const canvas = globe.querySelector('canvas')
    const hit = (x, y) => document.elementFromPoint(mapBox.left + x * mapBox.width, mapBox.top + y * mapBox.height)
    return {
      docked: card.closest('.globe-inspector') === globe.closest('.globe-stage').nextElementSibling,
      gap: cardBox.top - Math.max(mapBox.bottom, deckBox.bottom),
      widthDelta: Math.abs(cardBox.width - heroBox.width),
      heightDelta: Math.abs(mapBox.height - deckBox.height),
      cardHeight: cardBox.height,
      cardFits: card.scrollWidth <= card.clientWidth,
      stageTop: top.getBoundingClientRect().height,
      footFits: foot.scrollWidth <= foot.clientWidth,
      canvasExposed: [0.08, 0.5, 0.92].every((x) => [0.28, 0.5, 0.78].every((y) => hit(x, y) === canvas)),
    }
  }, selectors)
  assert.ok(layout.docked && layout.gap >= 0 && layout.widthDelta < 1 && layout.cardFits && layout.footFits && layout.canvasExposed, JSON.stringify(layout))
  if (mobile) assert.ok(layout.stageTop <= 64, `Mobile controls stack to ${layout.stageTop}px`)
  else {
    assert.ok(layout.heightDelta < 1, `Desktop hero panels differ by ${layout.heightDelta}px`)
    if (pair) assert.ok(layout.cardHeight <= 205, `Desktop pair inspector is ${layout.cardHeight}px tall`)
  }
}

function checkZoomedLabels({ labels, dots, texts, endpoints }, mode) {
  const waypoints = endpoints.filter(({ radius }) => radius === 3.6)
  assert.equal(waypoints.length, 3, `${mode}: expected three passive transit waypoints`)
  const captions = texts.map(({ text }) => text)
  for (const name of ['via Seattle', 'via Chicago', 'via New York']) {
    assert.ok(captions.includes(name), `${mode}: missing ${name}: ${captions}`)
  }
  assert.equal(captions.length, 4, `${mode}: unexpected canvas text ${captions}`)
  assert.equal(labels.filter(({ height }) => height === 22).length, 1, `${mode}: missing selected latency pill`)
  assert.equal(captions.filter((text) => /^AS\d+⇄AS\d+ · \d+(?:\.\d+)? ms$/.test(text)).length, 1,
    `${mode}: missing selected ASN pair`)
  const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  const markers = [...dots, ...waypoints].map(({ x, y, radius }) =>
    ({ x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 }))
  labels.forEach((box, index) => {
    assert.ok(![...markers, ...labels.slice(index + 1)].some((other) => overlaps(box, other)),
      `${mode}: overlapping canvas label at ${JSON.stringify(box)}`)
  })
}

async function checkTopology(page, focus) {
  await page.waitForFunction((id) => {
    const hits = window.globeRefs().hits
    return hits?.beacons.length && (id ? hits.arcs.length === 8 : hits.arcs.length === 0)
  }, focus)
  const { captions, arcs, endpoints, beacons } = await page.evaluate(() => ({
    captions: window.globeSample?.texts.map(({ text }) => text),
    ...window.globeRefs().hits,
  }))
  assert.ok(beacons.every(({ label }) => !label))
  assert.equal(endpoints.length, 0)
  if (focus) {
    assert.ok(arcs.every(({ link }) => link.source.id === focus || link.target.id === focus))
    assert.ok(captions.length <= 3 && captions.every((text) => /^\d+(?:\.\d+)? ms$/.test(text)),
      `Expected up to three compact RTT pills: ${captions}`)
  } else if (captions) {
    assert.deepEqual(captions, [])
  }
}

async function captureConnected(page) {
  await canvasClick(page, 'beacon', false, 8)
  const inspector = page.getByLabel('节点直连')
  await inspector.getByText('Nimbus Relay · 对等节点').waitFor()
  await checkTopology(page, 8)
  await checkDock(page, { pair: false })
  await page.mouse.move(0, 0)
  await capture(page, 'docs/preview-connected.png')
  await page.getByRole('button', { name: '浅色', exact: true }).click()
  await page.locator('html[data-tone="light"]').waitFor({ state: 'attached' })
  await capture(page, 'docs/preview-light.png')

  await page.getByRole('button', { name: '深色', exact: true }).click()
  await canvasClick(page, 'beacon', false, 14)
  await page.getByLabel('点对点遥测').getByText(/Lumen Relay/).waitFor()
  await checkDock(page)
  await page.mouse.move(0, 0)
  await capture(page, join(qa, 'desktop-selected-pair.png'))
  await canvasClick(page, 'beacon', false, 14)
  await inspector.waitFor()
  await canvasClick(page, 'beacon', false, 8)
  await inspector.waitFor({ state: 'hidden' })
  await checkTopology(page)
  await page.getByRole('button', { name: '2D 互联地图' }).click()
  await page.waitForFunction(() => window.globeRefs().camera.lon === 0)
  await checkTopology(page)
  await canvasClick(page, 'beacon', false, 8)
  await inspector.waitFor()
  await checkTopology(page, 8)
  await page.mouse.move(0, 0)
  await capture(page, 'docs/preview-2d.png')
  await page.keyboard.press('Escape')
  await inspector.waitFor({ state: 'hidden' })
  await checkTopology(page)
  await page.getByRole('button', { name: '3D 液态地球' }).click()
}

async function checkProgressiveSelection() {
  const { context, page } = await fixture()
  const slowProbe = Promise.withResolvers()
  try {
    await page.route('**/api/nodes/8/metrics?*', async (route) => {
      await slowProbe.promise
      await route.fulfill({ json: history(8) })
    })
    await page.goto(origin)
    const nimbus = page.locator('.node-card').filter({ has: page.getByRole('heading', { name: 'Nimbus Relay' }) })
    await page.locator('.node-card').filter({ has: page.getByRole('heading', { name: 'Kite Relay' }) })
      .locator('.card-latency').waitFor()
    assert.equal(await nimbus.locator('.card-latency').count(), 0)
    await canvasClick(page, 'beacon', false, 8)
    await page.getByLabel('节点直连').waitFor()
    await canvasClick(page, 'beacon', false, 16)
    const pair = page.getByLabel('点对点遥测')
    await pair.getByRole('button', { name: '以 B 为新起点' }).waitFor()
    assert.deepEqual(await pair.locator('.pair-direction b').allTextContents(), ['待测', '待测'])
    await page.waitForFunction(() => window.globeSample.dots.filter(({ radius }) => radius === 4.5).length === 2)
    assert.equal(await page.evaluate(() => window.globeRefs().hits.arcs.length), 0)
    slowProbe.resolve()
    await nimbus.locator('.card-latency').waitFor()
    await pair.locator('.pair-direction').first().getByText(/\d+ ms/).first().waitFor()
    await page.waitForFunction(() => window.globeRefs().hits.arcs.length === 1)
    await page.keyboard.press('Escape')
    await pair.waitFor({ state: 'hidden' })

    await page.getByRole('button', { name: 'Edge', exact: true }).click()
    const groupLinks = page.locator('.deck-grid article').filter({ hasText: '互联链路' })
    assert.equal(await groupLinks.locator('b').textContent(), '3 / 3')
    const nav = page.locator('.main-nav a.current')
    for (const [id, label] of [['backhaul', '回程'], ['fleet', '节点'], ['overview', '总览']]) {
      await page.locator('#' + id).evaluate((section) => section.scrollIntoView({ behavior: 'instant' }))
      await nav.getByText(label, { exact: true }).waitFor()
    }
  } finally {
    slowProbe.resolve()
    await context.close()
  }
}

async function checkSessionRefresh() {
  const { context, page } = await fixture({ admin: true })
  let authed = false
  let connections = 0
  const reconnect = Promise.withResolvers()
  try {
    await page.route('**/api/me', (route) =>
      route.fulfill({ json: { authed, site_name: 'Hello World Demo', public_page: true } }))
    await page.route('**/api/nodes', (route) =>
      route.fulfill({ json: { admin: authed, nodes: authed ? adminNodes : nodes } }))
    await page.routeWebSocket('**/api/ws*', async (ws) => {
      if (++connections > 1) await reconnect.promise
      ws.send(JSON.stringify({ admin: authed, nodes: authed ? adminNodes : nodes }))
    })
    await openFleet(page)
    const finance = page.getByText('总剩余价值', { exact: true })
    assert.equal(await finance.count(), 0)
    const visibility = (hidden) => page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
    await visibility(true)
    authed = true
    await visibility(false)
    await finance.waitFor()
    assert.equal(await page.locator('.deck-live').textContent(), '实时')

    await visibility(true)
    authed = false
    reconnect.resolve()
    await visibility(false)
    await finance.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('.deck-live').textContent(), '实时')
  } finally {
    reconnect.resolve()
    await context.close()
  }
}

async function checkGlass(page) {
  await page.getByRole('button', { name: '主题工坊' }).click()
  const toggle = page.getByRole('checkbox', { name: /^液态玻璃/ })
  await toggle.waitFor()
  const read = () => page.evaluate(() =>
    ['.app-header', '.telemetry-deck', '.stage-switch', 'dialog.drawer'].map((selector) => {
      const style = getComputedStyle(document.querySelector(selector))
      return { filter: style.backdropFilter, background: style.backgroundColor }
    }),
  )
  const glass = await read()
  assert.equal(glass[0].filter, 'blur(20px) saturate(1.6)')
  assert.ok(glass.slice(1).every(({ filter }) => filter === 'blur(20px) saturate(1.55)'))
  await toggle.uncheck()
  const solid = await read()
  assert.ok(solid.every(({ filter, background }) => filter === 'none' && background === 'rgb(18, 26, 43)'))
  await toggle.check()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
}

async function zoomedCaptures(page) {
  for (const [mode, path] of [
    ['2D 互联地图', 'desktop-2d-zoomed-route.png'],
    ['3D 大气地球', 'desktop-3d-zoomed.png'],
    ['3D 光栅地球', 'desktop-3d-raster-zoomed.png'],
  ]) {
    await page.getByRole('button', { name: mode }).click()
    const zoom = page.getByRole('button', { name: '放大地球' })
    for (let step = 0; step < 6; step++) await zoom.click()
    await page.waitForFunction(() => Math.abs(window.globeRefs().camera.zoom - 1.16 ** 6) < 1e-9)
    await page.getByLabel('定位节点').selectOption('10')
    await page.waitForFunction(() => Math.abs(window.globeRefs().camera.lon + 121.89) < 1e-6)
    const globe = page.locator('.globe canvas')
    await globe.press('ArrowLeft')
    await globe.press('ArrowLeft')
    await page.waitForFunction(() => Math.abs(window.globeRefs().camera.lon + 101.89) < 1e-6)
    await page.locator('.peering-card').getByRole('button', { name: /Harbor Relay/ }).click()
    const inspector = page.getByLabel('点对点遥测')
    await inspector.getByText(/绕路 \+/).waitFor()
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
    await page.waitForFunction(() => {
      const { arcs } = window.globeRefs().hits
      return arcs.length === 1 && arcs[0].link.key === JSON.stringify(['10', '15'])
    })
    assert.ok((await camera(page)).zoom >= 2.2)
    checkZoomedLabels(await page.evaluate(() => ({ ...window.globeSample, endpoints: window.globeRefs().hits.endpoints })), mode)
    await checkPassiveEndpoints(page)
    await checkDock(page)
    await capture(page, join(qa, path))
    await page.getByRole('button', { name: '浅色', exact: true }).click()
    await capture(page, join(qa, path.replace('.png', '-light.png')))
    await page.getByRole('button', { name: '深色', exact: true }).click()
    await inspector.getByRole('button', { name: '解除固定 (Esc)' }).click()
    await page.getByRole('button', { name: '重置视角' }).click()
  }
}

async function checkPassiveEndpoints(page) {
  const canvas = page.locator('.globe canvas')
  const points = await canvas.evaluate((canvas) => {
    const bounds = canvas.getBoundingClientRect()
    const { beacons, endpoints } = window.globeRefs().hits
    const available = ({ x, y }) => document.elementFromPoint(bounds.x + x, bounds.y + y) === canvas &&
      beacons.every((node) => Math.hypot(x - node.x, y - node.y) > 15 && (!node.label ||
        x < node.label.x || x > node.label.x + node.label.width || y < node.label.y || y > node.label.y + node.label.height))
    const waypoint = endpoints.find((point) => point.radius === 3.6 && point.box && available(point))
    return [waypoint, waypoint?.box && { x: waypoint.box.x + 2, y: waypoint.box.y + 2 }]
      .map((point) => point && { x: point.x + bounds.x, y: point.y + bounds.y })
  })
  assert.ok(points.every(Boolean), 'Expected an exposed transit diamond and transit tag')
  const inspector = page.getByLabel('点对点遥测')
  const before = await inspector.innerText()
  for (const { x, y } of points) {
    await page.mouse.move(x, y)
    assert.equal(await canvas.evaluate((element) => getComputedStyle(element).cursor), 'grab')
    assert.equal(await page.locator('.globe-tooltip').count(), 0)
    await page.mouse.click(x, y)
    assert.equal(await inspector.innerText(), before)
  }
}

async function canvasClick(page, type, double = false, nodeId) {
  const canvas = page.locator('.globe canvas')
  const point = await canvas.evaluate((canvas, { type, nodeId }) => {
    const box = canvas.getBoundingClientRect()
    const { beacons, endpoints, arcs } = window.globeRefs().hits
    const candidates = type === 'beacon' ? beacons.filter(({ beam }) => nodeId === undefined || beam.node.id === nodeId) : type === 'arc'
      ? arcs.flatMap(({ points }) => points.slice(4, -4))
      : [0.26, 0.73].flatMap((x) => [0.3, 0.68, 0.8].map((y) => ({ x: x * box.width, y: y * box.height })))
    return candidates.find((point) => {
      if (!point) return false
      const { x, y } = point
      return document.elementFromPoint(box.x + x, box.y + y) === canvas &&
        (type === 'beacon' || beacons.every((p) => {
          const label = p.label
          return Math.hypot(x - p.x, y - p.y) > 20 && (!label ||
            x < label.x - 4 || x > label.x + label.width + 4 || y < label.y - 4 || y > label.y + label.height + 4)
        })) && (type === 'beacon' || endpoints.every((p) => {
          const label = p.box
          return Math.hypot(x - p.x, y - p.y) > 12 && (!label ||
            x < label.x || x > label.x + label.width || y < label.y || y > label.y + label.height)
        })) && (type !== 'empty' || arcs.every(({ points }) =>
          points.every((p) => !p || Math.hypot(x - p.x, y - p.y) > 30),
        ))
    }) ?? null
  }, { type, nodeId })
  assert.ok(point, `Expected a clickable ${type} location`)
  await canvas[double ? 'dblclick' : 'click']({ position: { x: point.x, y: point.y } })
}

async function checkSelectionRotate(page) {
  const rotate = page.getByRole('button', { name: '自动旋转' })
  const waitForSpin = async () => page.waitForFunction((lon) => window.globeRefs().camera.lon !== lon, (await camera(page)).lon)
  const expectPaused = async (selector) => {
    await page.locator(selector).waitFor()
    assert.equal(await rotate.getAttribute('title'), '自动旋转（选中节点时已暂停，点击恢复）')
    const selected = await camera(page)
    await delay(300)
    assert.deepEqual(await camera(page), selected)
    return selected
  }
  if ((await rotate.getAttribute('aria-pressed')) !== 'true') await rotate.click()
  await waitForSpin()
  await canvasClick(page, 'beacon')
  const selected = await expectPaused('.pin-banner')
  await page.locator('.globe canvas').scrollIntoViewIfNeeded()
  await canvasClick(page, 'empty')
  await page.locator('.peering-card').waitFor({ state: 'hidden' })
  assert.equal((await camera(page)).zoom, selected.zoom)
  assert.equal((await camera(page)).lat, selected.lat)
  await waitForSpin()

  await canvasClick(page, 'beacon')
  await page.locator('.peering-card').waitFor()
  await canvasClick(page, 'arc')
  await expectPaused('.pair-telemetry')
  await rotate.click()
  await page.getByLabel('点对点遥测').waitFor({ state: 'hidden' })
  await waitForSpin()

  await rotate.click()
  await page.getByLabel('定位节点').selectOption('8')
  await page.locator('.pin-banner').waitFor()
  await rotate.click()
  await page.locator('.peering-card').waitFor({ state: 'hidden' })
  await waitForSpin()
  await rotate.click()
  await page.getByRole('button', { name: '重置视角' }).click()
  await page.waitForFunction(() => window.globeRefs().camera.zoom === 1)
  await page.getByRole('button', { name: '放大地球' }).click()
  await page.waitForFunction(() => window.globeRefs().camera.zoom === 1.16)
  await canvasClick(page, 'empty', true)
  await page.waitForFunction(() => window.globeRefs().camera.zoom === 1)
  console.log('Chromium verified zero camera movement during node and link selection, resumed rotation on clear, and an empty-canvas double-click reset.')
}

async function checkRotate(page, mode, checkRelief = false) {
  const rotate = page.getByRole('button', { name: '自动旋转' })
  const stage = page.locator('.globe canvas')
  assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), mode === 'reduce')
  if ((await rotate.getAttribute('aria-pressed')) !== 'true') await rotate.click()
  assert.equal(await rotate.getAttribute('aria-pressed'), 'true')
  const beacon = await stage.evaluate((canvas) => {
    const box = canvas.getBoundingClientRect()
    const match = window.globeRefs().hits.beacons.find(({ x, y }) => document.elementFromPoint(box.x + x, box.y + y) === canvas)
    return match && { x: box.x + match.x, y: box.y + match.y }
  })
  assert.ok(beacon, 'Expected a visible beacon to hover during rotation')
  await page.mouse.move(beacon.x, beacon.y)
  await page.locator('.globe-tooltip').waitFor()
  const start = await page.evaluate(() => document.timeline.currentTime)
  await page.waitForFunction((time) => document.timeline.currentTime > time + 620, start)
  if (checkRelief) {
    const raster = await page.evaluate(() => window.earthRaster)
    assert.ok(raster >= 192 && raster <= 320, `Expected moving relief resolution, got ${raster}`)
  }
  const frames = await page.evaluate((time) => window.globeFrames.filter((frame) => frame.time > time), start)
  await rotate.click()
  assert.ok(frames.length >= 24, `Expected frequent ${mode} redraws, saw ${frames.length} frames`)
  const intervals = []
  for (let i = 1; i < frames.length; i++) {
    const previous = frames[i - 1]
    const current = frames[i]
    const elapsed = current.time - previous.time
    assert.ok(elapsed > 0)
    intervals.push(elapsed)
    assert.ok(Math.abs(current.lon - previous.lon - Math.min(elapsed, 50) / 100) < 0.015)
    assert.equal(current.lat, previous.lat)
    assert.equal(current.zoom, previous.zoom)
  }
  intervals.sort((a, b) => a - b)
  const median = intervals[Math.floor(intervals.length / 2)]
  assert.ok(median <= 19, `Expected 60 Hz-class drawing, got ${median} ms median interval`)
  const stopped = await camera(page)
  await delay(150)
  assert.deepEqual(await camera(page), stopped)
  const speed = (frames.at(-1).lon - frames[0].lon) * 1000 / (frames.at(-1).time - frames[0].time)
  console.log(`Chromium ${mode}: ${speed.toFixed(1)}°/s across ${frames.length} draws (${median.toFixed(1)} ms median).`)
}

async function checkArcClick(page) {
  await canvasClick(page, 'beacon')
  await page.locator('.peering-card').waitFor()
  await page.getByRole('button', { name: '放大地球' }).click()
  await page.waitForFunction(() => window.globeRefs().camera?.zoom === 1.16)
  const before = await camera(page)
  const globe = page.locator('.globe canvas')
  const point = await globe.evaluate((canvas) => {
    const { hits } = window.globeRefs()
    const box = canvas.getBoundingClientRect()
    return hits.arcs.flatMap(({ points }) => points.slice(5, -5)).find((point) => {
      if (!point) return false
      const { x, y } = point
      return document.elementFromPoint(box.x + x, box.y + y) === canvas &&
        hits.beacons.every((beacon) => {
          const label = beacon.label
          return Math.hypot(x - beacon.x, y - beacon.y) > 20 && (!label ||
            x < label.x - 4 || x > label.x + label.width + 4 || y < label.y - 4 || y > label.y + label.height + 4)
        })
    })
  })
  assert.ok(point, 'A rendered arc should expose a clickable point')
  await globe.click({ position: { x: point.x, y: point.y } })
  await page.getByLabel('点对点遥测').waitFor()
  assert.equal(await page.locator('.pair-direction').count(), 2)
  await delay(700)
  assert.deepEqual(await camera(page), before)

  await page.getByRole('button', { name: '互联矩阵' }).click()
  const cells = page.locator('.heat-cell')
  assert.equal(await cells.count(), 9 * 8)
  await cells.first().click()
  await page.getByLabel('点对点遥测').waitFor()
  await delay(700)
  assert.deepEqual(await camera(page), before)
  console.log(`Arc and matrix selection preserved lon ${before.lon}, lat ${before.lat}, zoom ${before.zoom}.`)
}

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
  await checkTopology(guest)
  assert.ok(await guest.locator('.hero-split').evaluate((hero) =>
    hero.querySelector('.telemetry-deck').getBoundingClientRect().height === hero.querySelector('.globe').getBoundingClientRect().height))
  await capture(guest, 'preview.png')
  await captureConnected(guest)
  await checkProgressiveSelection()
  await checkSessionRefresh()
  await checkGlass(guest)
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
  await guest.getByRole('button', { name: '对比 Nimbus Relay' }).click()
  await guest.getByRole('button', { name: '对比 Kite Relay' }).click()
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
  await guest.locator('.globe-tooltip').getByText('点击展开连线', { exact: true }).waitFor()
  assert.ok(await guest.locator('.globe-tooltip').evaluate((tooltip) => {
    const map = tooltip.parentElement.getBoundingClientRect(), tip = tooltip.getBoundingClientRect()
    return tip.left >= map.left && tip.right <= map.right && tip.top >= map.top && tip.bottom <= map.bottom
  }))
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
  await checkSelectionRotate(guest)
  await zoomedCaptures(guest)

  const { context: adminContext, page: admin } = await fixture({ admin: true })
  await openFleet(admin)
  await admin.getByText('总剩余价值', { exact: true }).waitFor()
  assert.equal(await admin.locator('.deck-grid article').count(), 8)
  assert.ok(await admin.locator('.hero-split').evaluate((hero) =>
    hero.querySelector('.telemetry-deck').getBoundingClientRect().height === hero.querySelector('.globe').getBoundingClientRect().height))
  await admin.locator('.node-card .finance-dates').first().waitFor()
  assert.equal(await admin.getByRole('button', { name: '自动旋转' }).getAttribute('aria-pressed'), 'true')
  await admin.getByRole('button', { name: '自动旋转' }).click()
  assert.equal(await admin.getByRole('button', { name: '自动旋转' }).getAttribute('aria-pressed'), 'false')
  await admin.getByRole('button', { name: '自动旋转' }).click()
  assert.equal(await admin.getByRole('button', { name: '自动旋转' }).getAttribute('aria-pressed'), 'true')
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
  await admin.getByRole('button', { name: '地球与互联', exact: true }).click()
  await admin.getByRole('heading', { name: '主题切换与互测托管' }).waitFor()
  await admin.getByRole('button', { name: '暂停本主题全部互测' }).click()
  await admin.getByText('已暂停 9 个互测任务', { exact: true }).waitFor()
  assert.equal(meshTasks.length, 0)
  assert.equal(JSON.parse(site.meshSuspendedJson).reason, 'manual')
  await admin.getByRole('button', { name: '立即恢复本主题互测' }).click()
  await admin.getByText('运行中', { exact: true }).waitFor()
  assert.ok(meshTasks.length === 9 && meshTasks.every(({ nodes }) => nodes.length === 8))
  await admin.getByLabel('目标 Hub 主题').selectOption('default')
  await Promise.all([admin.waitForNavigation(), admin.getByRole('button', { name: '取消本主题互测并切换主题' }).click()])
  assert.equal(selectedTheme, 'default')
  assert.equal(meshTasks.length, 0)
  assert.equal(JSON.parse(site.meshSuspendedJson).reason, 'theme-switch')
  await admin.evaluate(() => fetch('/api/settings', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ theme: 'hello-world' }),
  }).then((response) => response.json()))
  await Promise.all([
    admin.waitForResponse((response) => response.url().endsWith('/api/themes/hello-world/config') &&
      response.request().method() === 'PUT' && !response.request().postDataJSON().meshSuspendedJson),
    openFleet(admin),
  ])
  assert.ok(meshTasks.length === 9 && meshTasks.every(({ nodes }) => nodes.length === 8))
  await adminContext.close()
  await guestContext.close()

  const { context: mobileContext, page: phone } = await fixture({ touch: true })
  await openFleet(phone)
  await checkWidth(phone)
  await checkTopology(phone)
  await phone.setViewportSize({ ...mobile, height: 1330 })
  await capture(phone, 'docs/mobile.png')
  await phone.setViewportSize(mobile)
  const touchGlobe = phone.locator('.globe canvas')
  await touchGlobe.scrollIntoViewIfNeeded()
  const touchBox = await touchGlobe.boundingBox()
  await waitForRadius(phone, 40)
  const touchView = await sample(phone)
  const touchInitial = touchView.radius
  await phone.mouse.move(touchBox.x + touchView.x, touchBox.y + touchView.y)
  await phone.locator('.globe-tooltip').waitFor()
  const cdp = await mobileContext.newCDPSession(phone)
  const x = Math.round(touchBox.x + touchBox.width / 2)
  const y = Math.round(touchBox.y + touchBox.height * 0.55)
  const finger = (id, clientX) => ({ x: clientX, y, id })
  const scrollBeforePinch = await phone.evaluate(() => scrollY)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger(1, x - 35), finger(2, x + 35)] })
  await phone.locator('.globe-tooltip').waitFor({ state: 'hidden' })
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
  await touchGlobe.scrollIntoViewIfNeeded()
  await checkDock(phone, { mobile: true, pair: false })
  await phone.locator('.peering-card').getByRole('button', { name: /Kite Relay/ }).click()
  await phone.locator('.pair-locations').getByText(/Tokyo, Japan/).waitFor()
  await checkWidth(phone)
  await phone.locator('.globe-stage').evaluate((stage) => {
    const header = document.querySelector('.app-header').getBoundingClientRect()
    scrollBy({ top: stage.getBoundingClientRect().top - header.bottom - 8, behavior: 'instant' })
  })
  await checkDock(phone, { mobile: true })
  await capture(phone, join(qa, 'mobile-selected-pair.png'))
  await phone.getByRole('button', { name: '切换亮暗色调' }).click()
  await phone.getByRole('button', { name: '2D 互联地图' }).click()
  await checkWidth(phone)
  await capture(phone, join(qa, 'mobile-selected-pair-2d-light.png'))
  await phone.getByLabel('点对点遥测').getByRole('button', { name: '解除固定 (Esc)' }).click()
  await phone.getByLabel('点对点遥测').waitFor({ state: 'hidden' })
  await phone.getByRole('button', { name: '表格视图' }).click()
  await phone.locator('.fleet-table .geo-label').first().waitFor()
  await checkWidth(phone)
  await phone.goto(origin + '/node/10')
  await phone.locator('.node-detail .geo-label').getByText('San Jose, United States').waitFor()
  await checkWidth(phone)
  await mobileContext.close()
  console.log('Chromium theme QA passed for billing, English locations, wheel and pinch.')

  const { context: demoContext, page: demo, requests } = await demoPage('reduce', 2)
  const demoUrl = demoOrigin + subpath
  await openFleet(demo, demoUrl)
  await checkTopology(demo)
  assert.deepEqual(await demo.locator('.main-nav a').allTextContents(), [' 总览', ' 节点', ' 回程'])
  assert.equal(await demo.locator('.node-card').count(), 9)
  assert.equal(await demo.locator('.card-latency .latency-reading').count(), 27)
  const initialCam = await camera(demo)
  assert.equal(initialCam.lat, 36)
  assert.equal(initialCam.zoom, 1)
  await demo.waitForFunction(() => performance.getEntriesByType('resource').some(({ name }) => name.includes('/assets/earth-relief-')))
  await demo.waitForFunction(() => document.fonts.status === 'loaded')
  const measurements = await demo.locator('.node-card .gauges, .node-card .node-speed').allTextContents()
  await demo.waitForFunction((previous) => {
    const current = [...document.querySelectorAll('.node-card .gauges, .node-card .node-speed')].map((el) => el.textContent)
    return current.some((value, index) => index % 2 === 0 && value !== previous[index]) &&
      current.some((value, index) => index % 2 === 1 && value !== previous[index])
  }, measurements)
  await demo.screenshot({ path: join(qa, 'demo-site.png'), animations: 'disabled', scale: 'css' })

  const hdCanvas = demo.locator('.globe canvas')
  const hdRaster = await hdCanvas.evaluate((canvas) => {
    const { width, height } = canvas.getBoundingClientRect()
    const diameter = Math.min(width * 0.36, height * 0.385) * 2
    window.earthRaster = undefined
    return Math.min(720, Math.ceil(diameter * devicePixelRatio))
  })
  if ((await demo.getByRole('button', { name: '自动旋转' }).getAttribute('aria-pressed')) === 'true') {
    await demo.getByRole('button', { name: '自动旋转' }).click()
  }
  await demo.getByRole('button', { name: '3D 大气地球' }).click()
  await demo.waitForFunction((resolution) => window.earthRaster === resolution, hdRaster)
  await capture(demo, join(qa, 'globe-nebula-hd.png'))
  await checkRotate(demo, 'reduce', true)
  await checkArcClick(demo)
  await demo.getByRole('button', { name: '2D 互联地图' }).click()
  assert.equal(await demo.getByRole('button', { name: '自动旋转' }).isDisabled(), true)

  await demo.getByRole('button', { name: '主题工坊' }).click()
  await demo.getByRole('combobox', { name: /^背景类型/ }).selectOption('image')
  await demo.getByRole('button', { name: '夜幕棱镜' }).click()
  await demo.waitForFunction(() => document.querySelector('.ambient-media')?.naturalWidth > 0)
  await demo.getByRole('button', { name: '关闭', exact: true }).click()
  await demo.getByRole('button', { name: '查看 Kite Relay 详情' }).click()
  await demo.getByRole('button', { name: '完整详情' }).click()
  await demo.waitForURL(demoUrl + 'node/1')
  const direct = await demo.goto(demoUrl + 'node/1?view=ping', { waitUntil: 'domcontentloaded' })
  assert.equal(direct.status(), 200)
  const pingPanel = demo.locator('.ping-history')
  await pingPanel.locator('.echart canvas').waitFor()
  await demo.locator('.history').first().locator('.echart canvas').waitFor()
  const pingTop = (await pingPanel.boundingBox()).y
  assert.ok(pingTop >= 60 && pingTop <= 150, `Legacy ping route scrolled to y=${pingTop}`)
  await demo.getByRole('button', { name: 'VPS互联', exact: true }).click()
  const assetPaths = requests.map((url) => new URL(url).pathname)
  assert.ok(assetPaths.every((path) => path.startsWith(subpath)), JSON.stringify(assetPaths))
  for (const resource of [/mock-hub\.js$/, /\.woff2$/, /earth-relief-.*\.webp$/, /backgrounds\/prism\.webp$/]) {
    assert.ok(assetPaths.some((path) => resource.test(path)), `Expected successful request for ${resource}`)
  }
  await demoContext.close()

  const { context: rootContext, page: demoRoot } = await demoPage('no-preference')
  await openFleet(demoRoot, demoOrigin + '/')
  await checkTopology(demoRoot)
  await checkRotate(demoRoot, 'no-preference')
  await rootContext.close()
  const fallback = await fetch(demoUrl + 'node/unlisted')
  assert.equal(fallback.status, 404)
  assert.equal(await fallback.text(), await readFile('dist-demo/404.html', 'utf8'))
  assert.deepEqual(errors, [])
  console.log('Chromium demo QA passed at root and project subpath with 9 live nodes, 72 directed RTTs and zero console or network errors.')
} finally {
  await browser?.close()
  server.close()
  demoServer.close()
}
