import assert from 'node:assert/strict'
import { test } from 'node:test'
import { discoverNodes, isPrivateOrReservedIp, meshPlan, type Task } from '../admin'
import type { Node } from '../types'

const nodes: Node[] = [
  { id: 1, name: 'One', online: true, metrics: null, ipv4: '8.8.8.8' },
  { id: 2, name: 'Two', online: true, metrics: null, ipv4: '1.1.1.1' },
  { id: 3, name: 'Three', online: true, metrics: null, ipv4: '9.9.9.9', ipv6: '2606:4700:4700::1111' },
]

test('mesh plans recognize ID names, legacy names and matching IPs regardless of port', () => {
  const tasks: Task[] = [
    { id: 10, name: ' [mEsH] DST:1 ', target: 'old.example:80', interval: 60, nodes: [2, 3] },
    { id: 11, name: '[MESH] Two', target: 'another.example:80', interval: 60, nodes: [1, 3] },
    { id: 12, name: 'Custom task', target: '[2606:4700:4700:0:0:0:0:1111]:22', interval: 60, nodes: [1, 2] },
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
  for (const ip of [
    '10.2.3.4',
    '172.31.5.4',
    '192.168.1.1',
    '100.127.0.1',
    '127.0.0.1',
    '169.254.1.2',
    '0.0.0.0',
    '192.0.2.2',
    '198.19.0.1',
    '198.51.100.2',
    '203.0.113.2',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fe91::1',
    'fd00::1',
    'ff02::1',
    '::ffff:192.168.1.1',
    '2001:db8::1',
    '3fff::1',
    '8.8.8.999',
    'not an IP',
  ])
    assert.ok(isPrivateOrReservedIp(ip), ip)
  for (const ip of ['1.1.1.1', '8.8.8.8', '100.128.0.1', '2606:4700:4700::1111', '2001:4860:4860::8888'])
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
    { ...nodes[0], ipv4: '10.0.0.1', ipv6: '2001:4860:4860::8888' },
    { ...nodes[1], ipv4: '10.0.0.2' },
  ]
  assert.deepEqual(await discoverNodes(fleet), {
    meta: { '1': { city: 'Test City', lat: 0, lng: 0, geoSource: 'ip', asn: 'AS12345', asnOrg: 'Test Network' } },
    missed: ['Two'],
  })
  assert.equal(calls.length, 3)
  assert.ok(calls.every((url) => url.includes(encodeURIComponent(fleet[0].ipv6!))))
})
