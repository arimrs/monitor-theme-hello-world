const GiB = 1024 ** 3
const now = () => Math.floor(Date.now() / 1000)
const started = now()
const nodes = demoFleet.map(([name, country, , , , group], index) => ({
  id: index + 1,
  name, country, group,
  public: true, online: true, last_seen_ago: 0,
  os: ['Debian 12', 'Ubuntu 24.04'][index % 2],
  cpu_name: 'Virtual CPU', cpu_cores: 2 + index % 3 * 2, arch: 'x86_64', virt: 'KVM',
  public_remark: 'Simulated telemetry',
  traffic_limit: 1024 * GiB,
}))
const nodeMeta = Object.fromEntries(demoFleet.map(([, , city, lat, lng], index) => [index + 1, {
  city, lat, lng, geoSource: 'manual', asn: `AS${64512 + index}`, asnOrg: 'Fictional Transit',
}]))
const me = { authed: false, site_name: 'Hello World Demo', public_page: true, history_days: 7 }
const config = {
  nodeMetaJson: JSON.stringify(nodeMeta),
  cardLatencyRulesText: '电信=上海电信\n联通=北京联通\n移动=广东移动',
}

function metrics(id, ts) {
  const wave = Math.sin(ts / 6 + id)
  const swell = Math.sin(ts / 21 - id)
  const cpu = 7 + id * 4.1 + wave * 5 + swell * 3
  const net_rx = Math.round((0.9 + id * 0.27 + wave * 0.27 + swell * 0.18) * 1024 ** 2)
  const net_tx = Math.round(net_rx * (0.29 + id % 3 * 0.08 + swell * 0.04))
  return {
    ts, cpu, cpu_max: cpu + 3.3,
    mem_used: Math.round((1 + id * 0.46 + swell * 0.11) * GiB), mem_total: 8 * GiB,
    disk_used: (17 + id * 4) * GiB, disk_total: 120 * GiB,
    swap_used: Math.round((0.05 + id * 0.01) * GiB), swap_total: 2 * GiB,
    net_rx, net_tx, net_rx_max: Math.round(net_rx * 1.21), net_tx_max: Math.round(net_tx * 1.14),
    uptime: 593_940 + id * 42_600 + ts - started,
    tcp: Math.round(20 + id * 3 + wave * 4), udp: 4 + id, procs: 53 + id * 4,
  }
}

function snapshot() {
  const ts = now()
  const elapsed = ts - started
  return { nodes: nodes.map((node) => {
    const { id } = node
    return {
      ...node, metrics: metrics(id, ts),
      month_rx: (54 + id * 22) * GiB + elapsed * 262_144,
      month_tx: (29 + id * 10) * GiB + elapsed * 90_112,
      total_rx: (330 + id * 61) * GiB + elapsed * 262_144,
      total_tx: (144 + id * 32) * GiB + elapsed * 90_112,
    }
  }) }
}

// Upper triangle in fleet order, with small directional differences added below.
const meshRtt = [
  [0, 68, 43, 231, 232, 225, 104, 163, 155],
  [0, 36, 163, 170, 174, 172, 235, 222],
  [0, 192, 196, 194, 139, 205, 192],
  [0, 9, 13, 145, 86, 95],
  [0, 8, 139, 82, 88],
  [0, 132, 76, 82],
  [0, 62, 58],
  [0, 16],
]
const carriers = [
  [101, '上海电信', [46, 78, 29, 187, 202, 207, 149, 215, 209]],
  [102, '北京联通', [55, 91, 39, 166, 183, 193, 158, 205, 229]],
  [103, '广东移动', [52, 64, 13, 206, 219, 223, 151, 226, 231]],
]

function history(id, query) {
  const hours = Math.min(168, Math.max(1, Number(query.get('hours')) || 1))
  const points = Math.min(360, Math.max(2, Math.round(Number(query.get('points')) || 60)))
  const step = Math.ceil(hours * 3600 / points)
  const end = Math.floor(now() / step) * step
  const times = Array.from({ length: points }, (_, index) => end - (points - 1 - index) * step)
  if (query.get('series') === 'metrics') return { step, metrics: times.map((ts) => metrics(id, ts)) }

  const peers = nodes.filter((node) => node.id !== id).map((node) => {
    const low = Math.min(id, node.id)
    const baseline = meshRtt[low - 1][Math.max(id, node.id) - low]
    return [node.id, `[MESH] dst:${node.id}`, baseline + (id > node.id ? 0.8 : 0)]
  })
  const tasks = [...carriers.map(([task, name, values]) => [task, name, values[id - 1]]), ...peers]
  const ping = tasks.flatMap(([task_id, , baseline]) => times.map((ts) => {
    const variation = Math.sin(ts / 65 + task_id + id) * Math.min(baseline * 0.14, 2.2)
    const loss = (Math.floor(ts / step) + id * 9 + task_id) % 71 === 0 ? 3 : 0
    return { task_id, ts, latency: Math.round((baseline + variation) * 10) / 10, loss }
  }))
  const totals = new Map()
  for (const { task_id, loss } of ping) totals.set(task_id, (totals.get(task_id) ?? 0) + loss)
  return {
    step, ping,
    probes: Object.fromEntries(tasks.map(([task, name]) => [task, name])),
    loss: Object.fromEntries(Array.from(totals, ([task, loss]) => [task, loss / points])),
  }
}

const base = new URL(document.baseURI).pathname
function apiPath(path) {
  return path.startsWith(base + 'api/') ? '/' + path.slice(base.length) : path
}

const nativeFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, document.baseURI)
  const path = apiPath(url.pathname)
  if (url.origin !== location.origin || !path.startsWith('/api/')) return nativeFetch(input, init)
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  signal?.throwIfAborted()
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  if (method !== 'GET') return Response.json({ error: 'Demo access is read-only' }, { status: 403 })
  if (path === '/api/me') return Response.json(me)
  if (path === '/api/nodes') return Response.json({ admin: false, ...snapshot() })
  if (path === '/api/themes') {
    return Response.json({ themes: [
      { short: 'hello-world', name: 'Hello World', selected: true, builtin: false },
      { short: 'default', name: 'Hub Default', selected: false, builtin: true },
    ] })
  }
  if (path === '/api/themes/hello-world/config') return Response.json(config)
  if (path === '/api/ping-tasks') return Response.json({ tasks: [] })
  const id = Number(/^\/api\/nodes\/(\d+)\/metrics$/.exec(path)?.[1])
  if (demoFleet[id - 1]) return Response.json(history(id, url.searchParams))
  return Response.json({ error: 'Unknown demo endpoint' }, { status: 404 })
}

const NativeSocket = window.WebSocket
class DemoSocket extends EventTarget {
  readyState = NativeSocket.CONNECTING
  #timer

  constructor(url) {
    super()
    this.url = url.href
    queueMicrotask(() => {
      if (this.readyState !== NativeSocket.CONNECTING) return
      this.readyState = NativeSocket.OPEN
      this.#emit(new Event('open'))
      if (this.readyState !== NativeSocket.OPEN) return
      const tick = () => this.#emit(new MessageEvent('message', { data: JSON.stringify(snapshot()), origin: location.origin }))
      this.#timer = setInterval(tick, 2000)
      tick()
    })
  }

  #emit(event) {
    this.dispatchEvent(event)
    this[`on${event.type}`]?.(event)
  }

  close() {
    if (this.readyState >= NativeSocket.CLOSING) return
    clearInterval(this.#timer)
    this.readyState = NativeSocket.CLOSED
    queueMicrotask(() => this.#emit(new CloseEvent('close', { code: 1000, wasClean: true })))
  }
}

window.WebSocket = new Proxy(NativeSocket, {
  construct(target, args, newTarget) {
    const url = new URL(args[0], document.baseURI)
    const matches = url.host === location.host && ['ws:', 'wss:'].includes(url.protocol) && apiPath(url.pathname) === '/api/ws'
    return matches ? new DemoSocket(url) : Reflect.construct(target, args, newTarget)
  },
})
