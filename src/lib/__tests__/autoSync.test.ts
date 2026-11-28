import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nodesMissingAsn, runAdminAutoSync } from '../autoSync'
import { readMeta } from '../geo'
import type { Node } from '../types'

const a: Node = { id: 1, name: 'RackNerd test', online: true, metrics: null, ipv4: '8.8.8.8' }
const b: Node = { id: 2, name: 'Known node', online: true, metrics: null, ipv4: '1.1.1.1' }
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
    '2': { asn: 'AS13335', lat: 0, lng: 0 },
  }
  let site = { nodeMetaJson: JSON.stringify(oldMeta), routeHopsJson: '{"1->2":[]}' }
  const tasks = [
    { id: 10, name: '[MESH] dst:1', target: '8.8.8.8:443', interval: 60, nodes: [2] },
    { id: 20, name: '[MESH] dst:2', target: '1.1.1.1:443', interval: 60, nodes: [1] },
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
    if (url === 'https://ipwho.is/8.8.8.8') {
      lookups.push(url)
      return Response.json({
        city: 'Provider city',
        latitude: 20,
        longitude: 30,
        connection: { asn: 15169, org: 'Google' },
      })
    }
    throw new Error('Unexpected request')
  })
  const first = await runAdminAutoSync(oldMeta)
  assert.deepEqual([first.asnUpdated, first.meshCreated, first.meshApplied], [1, 0, 0])
  assert.deepEqual(readMeta(first.configPatch!.nodeMetaJson!)[1], {
    ...oldMeta[1],
    asn: 'AS15169',
    asnOrg: 'Google',
  })
  assert.equal(site.routeHopsJson, '{"1->2":[]}')
  const repeated = await runAdminAutoSync(oldMeta)
  assert.deepEqual([repeated.asnUpdated, repeated.meshCreated, repeated.meshApplied], [0, 0, 0])
  assert.deepEqual(lookups, ['https://ipwho.is/8.8.8.8'])
  assert.deepEqual(writes, ['/api/themes/hello-world/config'])
})

test('a second sync repairs a failed assignment using the task already created', async (t) => {
  const tasks: { id: number; name: string; target: string; interval: number; nodes: number[] }[] = []
  const complete = {
    '1': { asn: 'AS15169', lat: 1, lng: 2 },
    '2': { asn: 'AS13335', lat: 3, lng: 4 },
  }
  let rejectFirstAssignment = true
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url === '/api/nodes') return Response.json({ admin: true, nodes: fleet })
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
