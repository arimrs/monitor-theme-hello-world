import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import {
  adminNodes, discoverNodes, getInstalledThemes, identifyThemeMeshTasks, isPrivateOrReservedIp, meshPlan, nodeIps,
  provisionMesh, resumeMeshTasks, suspendMeshTasks, switchHubTheme, type Task,
} from '../admin'
import { parseMeshSuspension } from '../config'
import type { Me, Node } from '../types'

const nodes: Node[] = [
  { id: 1, name: 'One', online: true, metrics: null, ipv4: '192.0.2.101' },
  { id: 2, name: 'Two', online: true, metrics: null, ipv4: '192.0.2.102' },
  { id: 3, name: 'Three', online: true, metrics: null, ipv4: '192.0.2.103', ipv6: '3ffe:100:200::3' },
]

test('admin fleet trusts explicit flags and revalidates auth on older Hubs', async (t) => {
  let admin: boolean | undefined = true
  let me: Me = { authenticated: true }
  const meRequests: RequestInit[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/nodes') return Response.json({ nodes, admin })
    assert.equal(url, '/api/me')
    meRequests.push(init)
    return Response.json(me)
  })

  assert.deepEqual(await adminNodes(), nodes)
  admin = false
  await assert.rejects(adminNodes(), /需要以管理员身份重新登录/)
  assert.equal(meRequests.length, 0)
  admin = undefined
  assert.deepEqual(await adminNodes(), nodes)
  me = { authed: false }
  await assert.rejects(adminNodes(), /需要以管理员身份重新登录/)
  assert.equal(meRequests.length, 2)
  for (const request of meRequests) {
    assert.equal(request.cache, 'no-store')
    const headers = new Headers(request.headers)
    assert.equal(headers.get('cache-control'), 'no-cache')
    assert.equal(headers.get('pragma'), 'no-cache')
  }
})

test('mesh plans recognize ID names, legacy names and matching IPs regardless of port', () => {
  const tasks: Task[] = [
    { id: 10, name: ' [mEsH] DST:1 ', target: 'old.example:80', interval: 60, nodes: [2, 3] },
    { id: 11, name: '[MESH] Two', target: 'another.example:80', interval: 60, nodes: [1, 3] },
    { id: 12, name: 'Custom task', target: '[3ffe:100:200:0:0:0:0:3]:22', interval: 60, nodes: [1, 2] },
  ]
  assert.equal(meshPlan(nodes, tasks, 443).planned.length, 0)
  assert.deepEqual(
    meshPlan(nodes, [], 443).planned.map((task) => task.name),
    ['[MESH] dst:1', '[MESH] dst:2', '[MESH] dst:3'],
  )
  const incomplete = [{ ...tasks[0], nodes: [2] }, ...tasks.slice(1)]
  assert.deepEqual(
    meshPlan(nodes, incomplete, 443).planned.map((task) => [task.task?.id, task.consumerIds]),
    [[10, [3]]],
  )
})

test('public ASN discovery skips private, shared, multicast and reserved IP ranges', () => {
  const privateNetworks = [
    [10, 2, 3, 4], [172, 31, 5, 4], [192, 168, 1, 1], [100, 127, 0, 1], [127, 0, 0, 1], [169, 254, 1, 2],
  ].map((octets) => octets.join('.'))
  for (const ip of [
    ...privateNetworks,
    '0.0.0.0',
    '192.0.2.2',
    '198.19.0.1',
    '198.51.100.2',
    '203.0.113.2',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    ['', '', '1'].join(':'),
    ['fe91', '', '1'].join(':'),
    ['fd00', '', '1'].join(':'),
    'ff02::1',
    '::ffff:' + privateNetworks[2],
    '2001:db8::1',
    '3fff::1',
    '192.0.2.999',
    'not an IP',
  ])
    assert.ok(isPrivateOrReservedIp(ip), ip)
  // Retired 6bone addresses exercise the unicast branch without fixtures pointing at live hosts.
  for (const ip of ['3ffe::1', '3ffe::8', '3ffe::10', '3ffe:100:200::3', '3ffe:200:300::5'])
    assert.ok(!isPrivateOrReservedIp(ip), ip)
})

test('discovery uses public IPv6 when IPv4 is private and falls back for a missing ASN', async (t) => {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    if (url.startsWith('https://ipwho.is/'))
      return Response.json({ city: 'Test City', latitude: 0, longitude: 0 })
    if (url.startsWith('https://ipapi.co/')) return Response.json({ error: true })
    return Response.json({ asn: 12345, organization: 'Test Network' })
  })
  const fleet = [
    { ...nodes[0], ipv4: [10, 0, 0, 1].join('.'), ipv6: '3ffe:200:300::5' },
    { ...nodes[1], ipv4: [10, 0, 0, 2].join('.') },
  ]
  assert.deepEqual(await discoverNodes(fleet), {
    meta: { '1': { city: 'Test City', lat: 0, lng: 0, geoSource: 'ip', asn: 'AS12345', asnOrg: 'Test Network' } },
    missed: ['Two'],
  })
  assert.equal(calls.length, 3)
  assert.ok(calls.every((url) => url.includes(encodeURIComponent(fleet[0].ipv6!))))
})

const peer = (id: number, fields: Partial<Node> = {}): Node =>
  ({ id, name: `Test peer ${id}`, online: true, metrics: null, ...fields })

test('IP extraction covers both address payloads and every legacy field, with normalized family order', () => {
  const node = peer(1, {
    addresses: [
      { family: 'v6', ip: ' [2001:0DB8:0:0::1] ', source: 'interface' },
      { address: '192.0.2.1', source: 'manual' },
      { family: 'v4', ip: '192.0.2.2', source: 'exit' },
      { ip: 'invalid' },
    ],
    ipv4_pin: '192.0.2.1',
    ipv4: '192.0.2.3',
    ipv4_auto: '192.0.2.4',
    ipv6_pin: '2001:db8::2',
    ipv6: '2001:db8::3',
    ipv6_auto: '2001:db8::4',
    ip: '192.0.2.5',
  })
  assert.deepEqual(nodeIps(node), [
    '192.0.2.1', '192.0.2.2', '2001:db8::1', '192.0.2.3', '192.0.2.4',
    '2001:db8::2', '2001:db8::3', '2001:db8::4', '192.0.2.5',
  ])
  assert.deepEqual(nodeIps({ ...node, ipv6_auto: '3ffe:100:200::3', ip: '3ffe::8' }), [
    '3ffe:100:200::3', '3ffe::8',
  ])
  assert.deepEqual(nodeIps(peer(1, { ipv4: '192.0.2.1', ipv6: '::ffff:192.0.2.1' })), ['192.0.2.1'])
  assert.deepEqual(
    meshPlan([node, peer(2, { ip: '198.51.100.2' })], [], 80).planned.map(({ target }) => target),
    ['192.0.2.1:80', '198.51.100.2:80'],
  )
})

test('NAT peers share IPv4 across distinct ports or fall back to IPv6, even when fleet order changes', () => {
  const a = peer(1, { ipv4_pin: '192.0.2.9', ipv6_auto: '2001:db8::1' })
  const b = peer(2, { ipv4_auto: '192.0.2.9' })
  const c = peer(3, { ip: '192.0.2.9', ipv6_pin: '2001:db8::3' })
  const targets = (fleet: Node[], tasks: Task[] = [], ports = {}) =>
    Object.fromEntries(meshPlan(fleet, tasks, 443, ports).planned.map(({ name, target }) => [name, target]))
  const expected = { '[MESH] dst:1': '[2001:db8::1]:443', '[MESH] dst:2': '192.0.2.9:443', '[MESH] dst:3': '[2001:db8::3]:443' }
  assert.deepEqual(targets([a, b, c]), expected)
  assert.deepEqual(targets([c, b, a]), expected)
  const shared = [b, { ...c, ipv6_pin: undefined }]
  assert.equal(meshPlan(shared, [], 443).skipped.length, 1)
  assert.deepEqual(targets(shared, [], { 3: { meshPort: 2222 } }), {
    '[MESH] dst:2': '192.0.2.9:443', '[MESH] dst:3': '192.0.2.9:2222',
  })

  const ambiguous = { id: 9, name: 'Existing check', target: '192.0.2.9:443', interval: 60, nodes: [1] }
  assert.deepEqual(meshPlan([a, b, c], [ambiguous], 443).matchedByIp, [])
  const unambiguous = { ...ambiguous, target: '192.0.2.9:2222' }
  assert.deepEqual(meshPlan([a, b, c], [unambiguous], 443, { 3: { meshPort: 2222 } }).matchedByIp, [
    { task: unambiguous, targetId: 3 },
  ])
  const existing = { ...ambiguous, name: '[MESH] dst:1', nodes: [2] }
  assert.equal(meshPlan([a, b], [existing], 443).skipped.length, 1)
  assert.deepEqual(meshPlan([a, b], [existing], 443, {}, { syncPorts: true }).planned.map(({ target }) => target), [
    '[2001:db8::1]:443', '192.0.2.9:443',
  ])
})

test('literal target updates keep task ID, interval and existing assignments, and leave domains untouched', async (t) => {
  const fleet = [peer(1, { ipv6_auto: '2001:db8::a' }), peer(2, { ip: '198.51.100.2' }), peer(3)]
  const stale: Task = { id: 9, name: '[MESH] dst:1', target: '192.0.2.1:80', interval: 25, nodes: [2, 99] }
  const domain: Task = { id: 10, name: '[MESH] dst:2', target: 'old.example:80', interval: 60, nodes: [1, 3] }
  let saved = stale
  const writes: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    assert.equal(url, '/api/ping-tasks')
    if (init?.method === 'POST') {
      const { base, ...body } = JSON.parse(String(init.body))
      assert.deepEqual(base, saved.nodes)
      saved = body
      writes.push(body)
      return Response.json({ id: body.id })
    }
    return Response.json({ tasks: [saved, domain] })
  })
  const metadata = { '1': { meshPort: 22 }, '2': { meshPort: 8080 } }
  const plan = meshPlan(fleet, [stale, domain], 443, metadata)
  assert.deepEqual(plan.planned, [{
    task: stale, name: stale.name, target: '[2001:db8::a]:22', needsUpdate: true, consumerIds: [3],
  }])
  const result = await provisionMesh(fleet, 443, metadata, { syncPorts: true })
  assert.deepEqual([result.created, result.applied, result.failures], [0, 1, []])
  assert.deepEqual(writes, [{ ...stale, target: '[2001:db8::a]:22', nodes: [2, 99, 3], auto_join: false }])
  assert.equal((await provisionMesh(fleet, 443, metadata)).applied, 0)
  assert.equal(writes.length, 1)
})

test('a blocked target update keeps that endpoint reserved until it can move', async (t) => {
  const fleet = [peer(1, { ip: '192.0.2.2' }), peer(2, { ip: '192.0.2.1' }), peer(3, { ip: '192.0.2.2' })]
  const stale = { id: 7, name: '[MESH] dst:1', target: '192.0.2.1:443', interval: 60, nodes: [2, 3] }
  const fixed = { id: 8, name: '[MESH] dst:3', target: '192.0.2.2:443', interval: 60, nodes: [1, 2] }
  const blocked = meshPlan(fleet, [stale, fixed], 443)
  assert.equal(blocked.skipped.length, 2)
  assert.equal(blocked.planned.length, 0)

  const writes: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json({ tasks: [stale, fixed] })
    writes.push(JSON.parse(String(init.body)))
    return new Response(null, { status: 409 })
  })
  const result = await provisionMesh(fleet, 443, { 1: { meshPort: 22 } })
  assert.equal(result.created, 0)
  assert.equal(result.failures.length, 2)
  assert.equal(writes.length, 1)
})

test('valid literal targets keep their existing port until calibration or an explicit override', () => {
  const fleet = [peer(1, { ip: '192.0.2.1' }), peer(2, { ip: '192.0.2.2' })]
  const tasks = [
    { id: 1, name: 'mesh dst:1', target: '192.0.2.1:80', interval: 60, nodes: [2] },
    { id: 2, name: '[MESH] Test peer 2', target: '192.0.2.2:80', interval: 60, nodes: [1] },
  ]
  assert.deepEqual(meshPlan(fleet, tasks, 443).planned, [])
  assert.deepEqual(meshPlan(fleet, tasks, 443, {}, { syncPorts: true }).planned.map((item) => item.target), ['192.0.2.1:443'])
  assert.deepEqual(meshPlan(fleet, tasks, 443, { 1: { meshPort: 22 } }).planned.map((item) => item.target), ['192.0.2.1:22'])
})

test('older Hubs merge assignments through task saves and preserve existing task settings', async (t) => {
  const fleet = [peer(1, { ip: '192.0.2.1' }), peer(2, { ip: '192.0.2.2' })]
  const task: Task = { id: 9, name: '[MESH] dst:1', target: 'old.example:80', interval: 30, nodes: [99], auto_join: true }
  const saved: Task[] = [task]
  let assignmentCalls = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/nodes/')) {
      assignmentCalls++
      return new Response(null, { status: 404 })
    }
    assert.equal(url, '/api/ping-tasks')
    if (init?.method !== 'POST') return Response.json({ tasks: saved })
    const { base, ...payload } = JSON.parse(String(init.body))
    if (!payload.id) {
      const id = saved.length + 9
      saved.push({ ...payload, id })
      return Response.json({ id })
    }
    const index = saved.findIndex(({ id }) => id === payload.id)
    assert.deepEqual(base, saved[index].nodes)
    saved[index] = payload
    return Response.json({ id: payload.id })
  })
  const result = await provisionMesh(fleet, 443)
  assert.deepEqual([result.created, result.applied, result.failures, assignmentCalls], [1, 2, [], 1])
  assert.deepEqual(saved, [
    { ...task, nodes: [99, 2] },
    { id: 10, name: '[MESH] dst:2', target: '192.0.2.2:443', interval: 60, nodes: [1], auto_join: false },
  ])
})

test('discovery looks up each public address once with at most three simultaneous requests', async (t) => {
  const ips = ['3ffe::1', '3ffe::8', '3ffe::9', '3ffe::44', '3ffe::10']
  let active = 0
  let maxActive = 0
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    maxActive = Math.max(maxActive, ++active)
    await new Promise<void>((resolve) => setImmediate(resolve))
    active--
    return Response.json({ city: 'Example City', latitude: 0, longitude: 0, connection: { asn: 64512 } })
  })
  const fleet = [...ips, ips[0], '192.0.2.1'].map((ip, index) => peer(index + 1, { addresses: [{ address: ip }] }))
  const result = await discoverNodes(fleet)
  assert.equal(maxActive, 3)
  assert.deepEqual(calls, ips.map((ip) => `https://ipwho.is/${encodeURIComponent(ip)}`))
  assert.equal(Object.keys(result.meta).length, 6)
  assert.deepEqual(result.missed, ['Test peer 7'])
})

const task = (id: number, name: string, nodes: number[], extra: Partial<Task> = {}): Task =>
  ({ id, name, nodes, target: 'edge.example:443', interval: 45, ...extra })

const lifecycleTasks = () => [
  task(10, '[MESH] dst:1', [2, 3], { auto_join: true }),
  task(11, '[MESH] Two', [1]),
  task(12, 'Private Link', [1, 2]),
  task(13, 'CT · Telecom', [1]),
  task(14, 'CU · Unicom', [1, 2]),
  task(15, 'CM · Mobile', [3]),
  task(16, 'International', [1, 3], { target: '192.0.2.103:443' }),
  task(17, '[MESH] dst:999', [], { auto_join: true }),
]
const configPath = '/api/themes/hello-world/config'
const mapping = { 'Private Link': 3, 'International': 999 }

function meshHub(t: TestContext, tasks: Task[], site: Record<string, unknown> = {}) {
  const writes: [string, any][] = []
  const history = new Map(tasks.map(({ id }) => [id, [{ timestamp: 100, value: 21 }]]))
  const state = {
    site, selected: 'hello-world', themesStatus: 200, rejectTask: 0, legacy: false,
    rejectConfig: false, rejectAssignment: false, concurrentNode: 0,
  }
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (body) writes.push([url, body])
    else if (method === 'DELETE') writes.push([`DELETE ${url}`, undefined])
    if (url === configPath) {
      if (body && state.rejectConfig) return new Response(null, { status: 503 })
      if (body) state.site = body
      return body ? new Response(null, { status: 204 }) : Response.json(state.site)
    }
    if (url === '/api/themes') {
      if (state.themesStatus !== 200) return new Response(null, { status: state.themesStatus })
      const short = state.selected.toLowerCase() === 'hello-world' ? state.selected : 'hello-world'
      return Response.json({ themes: [
        { short, name: 'Hello World', selected: state.selected === short, preview: true },
        { short: 'default', name: 'Hub Default', selected: state.selected === 'default', builtin: true },
        { short: '../invalid' },
      ] })
    }
    if (url === '/api/settings') {
      state.selected = body.theme
      return Response.json({ ok: true })
    }
    const deleteId = method === 'DELETE' ? Number(/^\/api\/ping-tasks\/(\d+)$/.exec(url)?.[1]) : 0
    if (deleteId) {
      if (deleteId === state.rejectTask) return new Response(null, { status: 503 })
      const index = tasks.findIndex((item) => item.id === deleteId)
      if (index >= 0) {
        tasks.splice(index, 1)
        history.delete(deleteId)
      }
      return new Response(null, { status: 204 })
    }
    if (url === '/api/ping-tasks') {
      if (!body) return Response.json({ tasks })
      if (body.id === state.rejectTask) return new Response(null, { status: 503 })
      const { base, ...fields } = body
      const row = tasks.find((item) => item.id === fields.id)
      if (!row) {
        const id = Math.max(0, ...tasks.map((item) => item.id)) + 1
        tasks.push({ ...fields, id })
        return Response.json({ id })
      }
      assert.deepEqual(base, row.nodes)
      if (state.concurrentNode && !fields.nodes.length) {
        fields.nodes.push(state.concurrentNode)
        state.concurrentNode = 0
      }
      Object.assign(row, fields)
      return Response.json({ id: row.id })
    }
    const nodeId = Number(/^\/api\/nodes\/(\d+)\/ping-tasks$/.exec(url)?.[1])
    if (nodeId) {
      if (state.legacy) return new Response(null, { status: 405 })
      if (state.rejectAssignment) return new Response(null, { status: 503 })
      assert.deepEqual(body.base, tasks.filter(({ nodes }) => nodes.includes(nodeId)).map(({ id }) => id))
      for (const row of tasks) {
        if (body.tasks.includes(row.id) && !row.nodes.includes(nodeId)) row.nodes.push(nodeId)
      }
      return new Response(null, { status: 204 })
    }
    throw new Error(`Unexpected request ${url}`)
  })
  return { state, writes, history }
}

test('suspend deletes owned [MESH] tasks, unassigns custom mapped probes with history intact, and leaves unrelated probes untouched', async (t) => {
  const tasks = lifecycleTasks()
  const original = structuredClone(tasks)
  const { state, writes, history } = meshHub(t, tasks, { footerText: 'Test' })
  assert.deepEqual(identifyThemeMeshTasks(nodes, tasks, mapping).map(({ id }) => id), [10, 11, 12, 17])
  const result = await suspendMeshTasks(nodes, mapping, 'manual')
  assert.deepEqual([result.suspendedTasks, result.unassignedNodes, result.failures], [4, 5, []])
  assert.deepEqual(writes.map(([url]) => url), [
    configPath, 'DELETE /api/ping-tasks/10', 'DELETE /api/ping-tasks/11', 'DELETE /api/ping-tasks/17', '/api/ping-tasks',
  ])
  assert.deepEqual(writes[4][1], { ...original[2], nodes: [], base: [1, 2], auto_join: false })
  assert.deepEqual(parseMeshSuspension(result.configPatch.meshSuspendedJson), {
    paused: true, reason: 'manual', tasks: { 12: [1, 2] },
  })
  assert.deepEqual(state.site, { footerText: 'Test', ...result.configPatch })
  assert.deepEqual(tasks.map(({ id }) => id), [12, 13, 14, 15, 16])
  assert.deepEqual(tasks.slice(1), original.slice(3, 7))
  assert.equal(history.has(10), false)
  assert.equal(history.has(11), false)
  assert.equal(history.has(17), false)
  assert.equal(history.has(12), true)
})

test('implicit IP reuse never claims known carrier or international probes', () => {
  const checks = ['Telecom', 'CU Unicom', 'China Mobile', 'International'].map((name, index) =>
    task(index + 1, name, [2], { target: '192.0.2.1:443' }),
  )
  const fleet = [peer(1, { ipv4: '192.0.2.1' }), peer(2)]
  const plan = meshPlan(fleet, checks, 443)
  assert.deepEqual(plan.matchedByIp, [])
  assert.equal(plan.planned[0]?.name, '[MESH] dst:1')
  assert.equal(meshPlan(fleet, checks, 443, {}, { mapping: { 1: '1' } }).planned.length, 0)
})

test('theme switch validates the target and waits for all unassignments, including concurrent additions', async (t) => {
  const tasks = lifecycleTasks()
  const { state, writes } = meshHub(t, tasks)
  assert.deepEqual((await getInstalledThemes()).map(({ short, selected, preview }) => [short, selected, preview]),
    [['hello-world', true, true], ['default', false, false]])
  for (const input of ['', 'hello-world', '../default']) await assert.rejects(switchHubTheme(input, nodes, mapping))
  assert.equal(writes.length, 0)
  state.rejectConfig = true
  await assert.rejects(switchHubTheme('default', nodes, mapping))
  assert.equal(writes.length, 1)
  state.rejectConfig = false
  state.rejectTask = 12
  await assert.rejects(switchHubTheme('default', nodes, mapping), /主题切换已停止/)
  assert.equal(state.selected, 'hello-world')
  state.rejectTask = 0
  state.concurrentNode = 3
  await assert.rejects(switchHubTheme('default', nodes, mapping), /仍有分配/)
  assert.equal(state.selected, 'hello-world')
  const result = await switchHubTheme('default', nodes, mapping)
  assert.equal(state.selected, 'default')
  assert.deepEqual(writes.slice(-3).map(([url]) => url), [configPath, '/api/ping-tasks', '/api/settings'])
  assert.deepEqual(writes.at(-1)?.[1], { theme: 'default' })
  assert.deepEqual(parseMeshSuspension(result.configPatch.meshSuspendedJson)?.tasks, { 12: [1, 2, 3] })
  assert.deepEqual(tasks.map(({ id }) => id), [12, 13, 14, 15, 16])
})

test('manual resume retries interrupted writes, supports the legacy Hub and accounts for the per-node cap', async (t) => {
  const tasks = [
    task(100, '[MESH] dst:1', []),
    task(101, '[MESH] dst:2', []),
    ...Array.from({ length: 64 }, (_, i) => task(i + 1, `Unrelated ${i}`, [3])),
  ]
  const snapshot = JSON.stringify({ paused: true, reason: 'manual', tasks: { 100: [2, 3, 99], 101: [1], 102: [1] } })
  const { state, writes } = meshHub(t, tasks, { meshSuspendedJson: snapshot })
  state.rejectAssignment = true
  const fleet = nodes.map((row) => ({ ...row, ipv4: undefined, ipv6: undefined }))
  const failed = await resumeMeshTasks(fleet, 443, {}, {}, snapshot)
  assert.equal(failed.failures.length, 2)
  assert.equal(state.site.meshSuspendedJson, snapshot)
  state.legacy = true
  const result = await resumeMeshTasks(fleet, 443, {}, {}, snapshot)
  assert.deepEqual(result.failures, [])
  assert.deepEqual(tasks.slice(0, 2).map(({ nodes }) => nodes), [[2], [1]])
  assert.ok(result.skipped >= 1)
  assert.deepEqual(result.configPatch, { meshSuspendedJson: '{}' })
  assert.deepEqual(writes.at(-1), [configPath, {}])
})

test('theme-switch resume rebuilds deleted mesh tasks and clears an empty suspension snapshot', async (t) => {
  for (const status of [200, 404, 405]) {
    await t.test(`GET /api/themes returns ${status}`, async (t) => {
      const snapshot = JSON.stringify({ paused: true, reason: 'theme-switch', tasks: {} })
      const tasks: Task[] = []
      const { state, writes } = meshHub(t, tasks, { meshSuspendedJson: snapshot })
      state.selected = 'Hello-World'
      state.themesStatus = status

      const result = await resumeMeshTasks(nodes, 443, {}, {}, snapshot, { automatic: true })

      assert.deepEqual([result.created, result.applied, result.failures], [3, 6, []])
      assert.deepEqual(tasks.map(({ name, nodes: peers }) => [name, [...peers].sort((a, b) => a - b)]), [
        ['[MESH] dst:1', [2, 3]],
        ['[MESH] dst:2', [1, 3]],
        ['[MESH] dst:3', [1, 2]],
      ])
      assert.deepEqual(result.configPatch, { meshSuspendedJson: '{}' })
      assert.deepEqual(state.site, {})
      assert.deepEqual(writes.at(-1), [configPath, {}])
    })
  }
})

test('mapped task retains auto-join after repeated suspension and resume', async (t) => {
  const custom = task(12, 'Private Link', [1], { auto_join: true })
  meshHub(t, [custom])
  await suspendMeshTasks(nodes, mapping, 'manual')
  const again = await suspendMeshTasks(nodes, mapping, 'manual')
  assert.equal(custom.auto_join, false)
  const snapshot = again.configPatch.meshSuspendedJson
  assert.deepEqual(parseMeshSuspension(snapshot)?.autoJoin, [12])
  const result = await resumeMeshTasks(nodes, 443, {}, mapping, snapshot)
  assert.deepEqual(result.failures, [])
  assert.equal(custom.auto_join, true)
  assert.ok(custom.nodes.includes(1))
})

test('an empty fleet cannot consume a saved assignment snapshot', async (t) => {
  const snapshot = JSON.stringify({ paused: true, reason: 'theme-switch', tasks: { 12: [1] }, autoJoin: [12] })
  const { writes } = meshHub(t, [task(12, 'Private Link', [])], { meshSuspendedJson: snapshot })
  await assert.rejects(resumeMeshTasks([], 443, {}, mapping, snapshot, { automatic: true }), /已保留/)
  assert.deepEqual(writes, [])
})
