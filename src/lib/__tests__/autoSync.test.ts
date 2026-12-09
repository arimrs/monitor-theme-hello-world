import assert from 'node:assert/strict'
import { test } from 'node:test'
import { meshSyncSignature, nodesMissingAsn, runAdminAutoSync } from '../autoSync'
import { readMeta } from '../geo'
import { buildMesh, probeSummaries } from '../mesh'
import type { Node } from '../types'

const a: Node = { id: 1, name: 'Test relay', online: true, metrics: null, ipv6: '3ffe::8' }
const b: Node = { id: 2, name: 'Known node', online: true, metrics: null, ipv4: '192.0.2.2' }
const fleet = [a, b]

test('only confirmed ASN and valid coordinates count as complete metadata', () => {
  assert.deepEqual(
    nodesMissingAsn(fleet, {
      '1': { city: 'Custom city', lat: 12, lng: 34 },
      '2': { asn: '64512', lat: 0, lng: 0 },
    }),
    [a],
  )
  assert.deepEqual(
    nodesMissingAsn(fleet, {
      '1': { asn: 'AS64512', lat: 100, lng: 34 },
      '2': { asn: 'invalid', lat: 0, lng: 0 },
    }),
    fleet,
  )
})

test('background sync fills missing metadata once and reuses all existing mesh assignments', async (t) => {
  const oldMeta = {
    '1': { city: 'Pinned city', lat: 12, lng: 34, price: 7 },
    '2': { asn: 'AS64513', lat: 0, lng: 0 },
  }
  let site = { nodeMetaJson: JSON.stringify(oldMeta), routeHopsJson: '{"1->2":[]}' }
  const tasks = [
    { id: 10, name: '[MESH] dst:1', target: '[3ffe::8]:443', interval: 60, nodes: [2] },
    { id: 20, name: '[MESH] dst:2', target: '192.0.2.2:443', interval: 60, nodes: [1] },
  ]
  const writes: string[] = []
  const lookups: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT' || init?.method === 'POST') writes.push(url)
    if (url === '/api/nodes') return Response.json({ admin: true, nodes: fleet })
    if (url === '/api/ping-tasks') return Response.json({ tasks })
    if (url === '/api/themes/hello-world/config') {
      if (init?.method === 'PUT') site = JSON.parse(String(init.body))
      return Response.json(site)
    }
    if (url === 'https://ipwho.is/3ffe%3A%3A8') {
      lookups.push(url)
      return Response.json({
        city: 'Provider city',
        latitude: 20,
        longitude: 30,
        connection: { asn: 64512, org: 'Test transit' },
      })
    }
    throw new Error('Unexpected request')
  })
  const first = await runAdminAutoSync(oldMeta)
  assert.deepEqual([first.asnUpdated, first.meshCreated, first.meshApplied], [1, 0, 0])
  assert.deepEqual(readMeta(first.configPatch!.nodeMetaJson!)[1], {
    ...oldMeta[1],
    asn: 'AS64512',
    asnOrg: 'Test transit',
  })
  assert.equal(site.routeHopsJson, '{"1->2":[]}')
  const repeated = await runAdminAutoSync(oldMeta)
  assert.deepEqual([repeated.asnUpdated, repeated.meshCreated, repeated.meshApplied], [0, 0, 0])
  assert.deepEqual(lookups, ['https://ipwho.is/3ffe%3A%3A8'])
  assert.deepEqual(writes, ['/api/themes/hello-world/config'])
})

test('a second sync repairs a failed assignment using the task already created', async (t) => {
  const tasks: { id: number; name: string; target: string; interval: number; nodes: number[] }[] = []
  const complete = {
    '1': { asn: 'AS64512', lat: 1, lng: 2 },
    '2': { asn: 'AS64513', lat: 3, lng: 4 },
  }
  let rejectFirstAssignment = true
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/nodes') return Response.json({ admin: true, nodes: fleet })
    if (url === '/api/themes/hello-world/config') return Response.json({})
    if (url === '/api/ping-tasks') {
      if (init?.method !== 'POST') return Response.json({ tasks })
      const id = tasks.length + 1
      tasks.push({ ...JSON.parse(String(init.body)), id })
      return Response.json({ id })
    }
    const assignment = /^\/api\/nodes\/(\d+)\/ping-tasks$/.exec(url)
    if (assignment && init?.method === 'PUT') {
      if (rejectFirstAssignment) {
        rejectFirstAssignment = false
        return new Response(null, { status: 409 })
      }
      const consumer = Number(assignment[1])
      const { tasks: ids } = JSON.parse(String(init.body))
      for (const task of tasks) if (ids.includes(task.id)) task.nodes.push(consumer)
      return new Response(null, { status: 204 })
    }
    throw new Error('Unexpected request')
  })
  const [first, second] = await Promise.all([runAdminAutoSync(complete), runAdminAutoSync(complete)])
  const third = await runAdminAutoSync(complete)
  assert.equal(first.failures?.length, 1)
  assert.equal(second.failures, undefined)
  assert.deepEqual(
    [first, second, third].map(({ meshCreated, meshApplied }) => [meshCreated, meshApplied]),
    [
      [2, 1],
      [0, 1],
      [0, 0],
    ],
  )
  assert.deepEqual(
    tasks.map(({ name, nodes }) => [name, nodes]),
    [
      ['[MESH] dst:1', [2]],
      ['[MESH] dst:2', [1]],
    ],
  )
})

test('sync signature changes when a node connects, gets IPs or changes ports', () => {
  const offline = { ...a, ipv6: undefined, online: false }
  const online = { ...offline, online: true }
  const addressed = { ...online, addresses: [{ address: '2001:0DB8::1' }] }
  const normalized = { ...online, ipv6: '2001:db8::1' }
  const signature = (node: Node, port = 443, meta = {}) => meshSyncSignature([node, b], port, meta)
  assert.notEqual(signature(offline), signature(online))
  assert.notEqual(signature(online), signature(addressed))
  assert.equal(signature(addressed), meshSyncSignature([b, normalized], 443, {}))
  assert.notEqual(signature(addressed), signature(addressed, 80))
  assert.notEqual(signature(addressed), signature(addressed, 443, { 1: { meshPort: 22 } }))
  assert.notEqual(signature(addressed), meshSyncSignature([addressed, b], 443, {}, '{"paused":true,"reason":"manual","tasks":{}}'))
})

test('sync rescues custom IP-matched task IDs so visitors without IP fields see both mesh directions', async (t) => {
  const one = { ...a, ipv6: undefined, name: 'Orchid Compute', ipv4: '192.0.2.1', country: 'AU' }
  const two = { ...b, name: 'Quartz Transit', ipv4: undefined, addresses: [{ address: '2001:db8::2' }], country: 'BR' }
  const complete = {
    '1': { asn: 'AS64512', lat: -33.869, lng: 151.209 },
    '2': { asn: 'AS64513', lat: -23.55, lng: -46.633 },
  }
  const tasks = [
    { id: 10, name: '[MESH] dst:1', target: '192.0.2.1:443', interval: 60, nodes: [2] },
    { id: 20, name: 'South link TCP', target: '[2001:db8:0:0::2]:22', interval: 60, nodes: [1] },
    { id: 21, name: 'Quartz Transit', target: '[2001:db8::2]:80', interval: 60, nodes: [1] },
    { id: 22, name: 'Custom mapped TCP', target: '[2001:db8::2]:8080', interval: 60, nodes: [1] },
  ]
  const mapping = { 'Custom mapped TCP': '2', 99: '1' }
  let site = { meshProbeMappingJson: JSON.stringify(mapping) }
  const writes: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (init?.method) writes.push(`${init.method} ${url}`)
    if (url === '/api/nodes') return Response.json({ admin: true, nodes: [one, two] })
    if (url === '/api/ping-tasks') return Response.json({ tasks })
    if (url === '/api/themes/hello-world/config') {
      if (init?.method === 'PUT') site = JSON.parse(String(init.body))
      return Response.json(site)
    }
    throw new Error('Unexpected request')
  })
  const result = await runAdminAutoSync(complete, 443, mapping)
  assert.deepEqual([result.meshCreated, result.meshApplied, result.failures], [0, 0, undefined])
  const text = result.configPatch!.meshProbeMappingJson!
  assert.deepEqual(JSON.parse(text), { ...mapping, 20: '2' })
  assert.equal(text, site.meshProbeMappingJson)

  const probes = new Map([tasks[0], tasks[1]].map((task) => [String(task.nodes[0]), probeSummaries({
    metrics: [], loss: {}, probes: { [task.id]: task.name }, ping: [{ task_id: task.id, ts: 1, latency: 180 }],
  })]))
  const publicFleet = [{ ...one, ipv4: undefined }, { ...two, addresses: undefined }]
  assert.equal(buildMesh(publicFleet, probes, complete, '', '{}').length, 1)
  assert.deepEqual(
    buildMesh(publicFleet, probes, complete, '', text).map(({ source, target }) => [source.id, target.id]),
    [[1, 2], [2, 1]],
  )
  const repeat = await runAdminAutoSync(complete, 443, mapping)
  assert.equal(repeat.configPatch, undefined)
  assert.deepEqual(writes, ['PUT /api/themes/hello-world/config'])
})

test('background sync refreshes stale canonical IPs and honors saved per-node ports without a config write', async (t) => {
  const refreshed = [{ ...a, ipv6: undefined, ipv4_auto: '198.51.100.4' }, { ...b, ipv4: '192.0.2.2' }]
  const complete = {
    '1': { asn: 'AS64512', lat: 1, lng: 2, meshPort: 22 },
    '2': { asn: 'AS64513', lat: 3, lng: 4 },
  }
  const writes: string[] = []
  const tasks = [
    { id: 5, name: '[MESH] dst:1', target: '192.0.2.1:443', interval: 60, nodes: [2] },
    { id: 6, name: '[MESH] dst:2', target: 'old.example:80', interval: 60, nodes: [1] },
  ]
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (init?.method) writes.push(`${init.method} ${url}`)
    if (url === '/api/nodes') return Response.json({ admin: true, nodes: refreshed })
    if (url === '/api/themes/hello-world/config') return Response.json({})
    assert.equal(url, '/api/ping-tasks')
    if (init?.method === 'POST') {
      const { id, target } = JSON.parse(String(init.body))
      assert.equal(id, 5)
      tasks[0].target = target
      return Response.json({ id })
    }
    return Response.json({ tasks })
  })
  assert.equal((await runAdminAutoSync(complete, 80)).meshApplied, 1)
  assert.deepEqual(tasks.map(({ target }) => target), ['198.51.100.4:22', 'old.example:80'])
  assert.equal((await runAdminAutoSync(complete, 80)).meshApplied, 0)
  assert.deepEqual(writes, ['POST /api/ping-tasks'])
})

test('returning to Hello World restores saved assignments and provisions new peers once', async (t) => {
  const newPeer = { id: 3, name: 'New relay', online: true, metrics: null, ipv4: '192.0.2.3' }
  const complete = Object.fromEntries([1, 2, 3].map((id) => [id, { asn: 'AS64512', lat: id, lng: id }]))
  const tasks = [
    { id: 10, name: '[MESH] dst:1', target: 'edge-a.example:443', interval: 60, nodes: [] as number[] },
    { id: 20, name: '[MESH] dst:2', target: 'edge-b.example:443', interval: 60, nodes: [] as number[] },
    { id: 30, name: 'CT Telecom', target: 'carrier.example:443', interval: 60, nodes: [2] },
  ]
  const snapshot = JSON.stringify({ paused: true, reason: 'theme-switch', tasks: { 10: [2, 99], 20: [1], 99: [1] } })
  let site = { meshSuspendedJson: snapshot, footerText: 'Fixture' }
  let selected = 'default'
  const writes: string[] = []
  const assignments: [number, number[]][] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (body) writes.push(url)
    if (url === '/api/nodes') return Response.json({ admin: true, nodes: [...fleet, newPeer] })
    if (url === '/api/themes') return Response.json({ themes: [{ short: selected, selected: true }] })
    if (url === '/api/themes/hello-world/config') {
      if (body) site = body
      return Response.json(site)
    }
    if (url === '/api/ping-tasks') {
      if (!body) return Response.json({ tasks })
      tasks.push({ ...body, id: 40 })
      return Response.json({ id: 40 })
    }
    const consumer = Number(/^\/api\/nodes\/(\d+)\/ping-tasks$/.exec(url)?.[1])
    if (consumer) {
      assignments.push([consumer, body.tasks])
      for (const task of tasks) {
        if (body.tasks.includes(task.id) && !task.nodes.includes(consumer)) task.nodes.push(consumer)
      }
      return new Response(null, { status: 204 })
    }
    throw new Error('Unexpected request')
  })
  // An existing tab with an old config must leave the assignments suspended.
  const inactive = await runAdminAutoSync(complete)
  assert.equal(inactive.configPatch?.meshSuspendedJson, snapshot)
  assert.equal(inactive.pausedReason, 'theme-switch')
  assert.deepEqual(writes, [])
  selected = 'hello-world'
  const result = await runAdminAutoSync(complete, 443, {}, snapshot)
  assert.deepEqual([result.meshCreated, result.meshApplied, result.failures], [1, 6, undefined])
  assert.equal(result.pausedReason, undefined)
  assert.deepEqual(assignments.slice(0, 2), [[2, [30, 10]], [1, [20]]])
  assert.ok(assignments.every(([id, probes]) => id !== 99 && !probes.includes(99)))
  assert.deepEqual(tasks.map(({ nodes }) => nodes.sort()), [[2, 3], [1, 3], [2], [1, 2]])
  assert.deepEqual(result.configPatch, { meshSuspendedJson: '{}' })
  assert.deepEqual(site, { footerText: 'Fixture' })
  const count = writes.length
  assert.equal((await runAdminAutoSync(complete, 443, {}, snapshot)).meshApplied, 0)
  assert.equal(writes.length, count)
})

test('a manual pause still permits ASN discovery but blocks every mesh write', async (t) => {
  const snapshot = '{"paused":true,"reason":"manual","tasks":{"10":[2]}}'
  const meta = { 1: { lat: 1, lng: 2 }, 2: { asn: 'AS64513', lat: 3, lng: 4 } }
  let site = { meshSuspendedJson: snapshot, nodeMetaJson: JSON.stringify(meta) }
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/nodes') return Response.json({ admin: true, nodes: fleet })
    if (url === '/api/themes/hello-world/config') {
      if (init?.method === 'PUT') site = JSON.parse(String(init.body))
      return Response.json(site)
    }
    if (url.startsWith('https://ipwho.is/')) return Response.json({ latitude: 1, longitude: 2, asn: 64512 })
    requests.push(url)
    return new Response(null, { status: 500 })
  })
  const result = await runAdminAutoSync(meta, 443, {}, snapshot)
  assert.deepEqual([result.asnUpdated, result.meshCreated, result.meshApplied, result.failures], [1, 0, 0, undefined])
  assert.equal(result.pausedReason, 'manual')
  assert.deepEqual(requests, [])
  assert.equal(site.meshSuspendedJson, snapshot)
  assert.equal(readMeta(site.nodeMetaJson)[1].asn, 'AS64512')
})
