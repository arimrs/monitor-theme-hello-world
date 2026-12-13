import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { test } from 'node:test'
import { frameText } from '../api'
import { api } from '../http'
import {
  billingMonths,
  byGroup,
  canonicalCycle,
  dateDay,
  expiresIn,
  groups,
  historyWindows,
  lastSeenAgo,
  parseHistory,
  parseNodes,
  visitorNode,
  pingSeries,
  UNGROUPED,
} from '../protocol'
import type { Node } from '../types'

test('expiry uses hub calendar values including zero, null and negative days', () => {
  const now = new Date(2026, 2, 28, 16)
  const expires_at = '2026-03-30'
  assert.equal(expiresIn({ expires_at, expires_in: 0 }, now), 0)
  assert.equal(expiresIn({ expires_at, expires_in: null }, now), null)
  assert.equal(expiresIn({ expires_at, expires_in: -3 }, now), -3)
  assert.equal(expiresIn({ expires_at }, now), 2)
  assert.equal(expiresIn({ expires_at: 'bad' }, now), null)
  assert.equal(dateDay('2026-02-30'), null)
  assert.equal(dateDay('2028-02-29'), Date.UTC(2028, 1, 29))
})

test('offline duration trusts hub values across clock offsets and hides them when freshly connected', () => {
  assert.equal(lastSeenAgo({ online: false, last_seen: 5, last_seen_ago: 0 }, 10_000), 0)
  assert.equal(lastSeenAgo({ online: false, last_seen: 5, last_seen_ago: null }, 10_000), null)
  assert.equal(lastSeenAgo({ online: true, last_seen: 5, last_seen_ago: 100 }, 10_000), null)
  assert.equal(lastSeenAgo({ online: false, last_seen: 5 }, 10_000), 5)
  assert.equal(lastSeenAgo({ online: false, last_seen: 0 }, 10_000), null)
  assert.equal(lastSeenAgo({ online: false, last_seen: 15 }, 10_000), 0)
})

test('all billing cycles and custom month bounds follow hub semantics', () => {
  assert.deepEqual(
    ['monthly', 'quarterly', 'semiannual', 'yearly', 'biennial', 'triennial', 'once', '60m', '1200m'].map(
      billingMonths,
    ),
    [1, 3, 6, 12, 24, 36, 0, 60, 1200],
  )
  for (const invalid of ['0m', '1201m', '4.5m', 'monthlyy', 'constructor', '', undefined])
    assert.ok(Number.isNaN(billingMonths(invalid)))
  assert.equal(canonicalCycle('12m'), 'yearly')
  assert.equal(canonicalCycle('60m'), '60m')
  assert.equal(canonicalCycle('foo'), '')
})

test('groups preserve first appearance and avoid collisions with arbitrary group labels', () => {
  const nodes: Node[] = ['', 'EU', 'all', '未分组', 'EU', '', '*'].map((group, id) => ({
    id,
    group,
    name: String(id),
    online: true,
    metrics: null,
  }))
  assert.deepEqual(groups(nodes), [null, UNGROUPED, 'EU', 'all', '未分组', '*'])
  assert.deepEqual(
    byGroup(nodes, '未分组').map((node) => node.id),
    [3],
  )
  assert.deepEqual(
    byGroup(nodes, UNGROUPED).map((node) => node.id),
    [0, 5],
  )
  assert.equal(byGroup(nodes, null), nodes)
  assert.deepEqual(groups([{ group: '' }, {}]), [])
  assert.deepEqual(groups([{ group: 'EU' }]), [null, 'EU'])
})

test('history windows include retention and suppress near-duplicate controls', () => {
  assert.deepEqual(historyWindows(1), [1, 6, 24])
  assert.deepEqual(historyWindows(7), [1, 6, 24, 168])
  assert.deepEqual(historyWindows(8), [1, 6, 24, 192])
  assert.deepEqual(historyWindows(100), [1, 6, 24, 168, 720, 2400])
  assert.deepEqual(historyWindows(113), [1, 6, 24, 168, 720, 2160, 2712])
  assert.deepEqual(historyWindows(undefined), historyWindows(7))
})

test('snapshots survive offline, reconnecting, partial metrics, duplicate IDs and malformed nodes', () => {
  const nodes = parseNodes({
    nodes: [
      null,
      { id: 1, online: false, metrics: { cpu: 35 } },
      { id: 2, name: 'fresh', online: true, metrics: null },
      { id: 3, name: '<img>', online: true, metrics: { cpu: 'bad', uptime: 500, net_tx: NaN } },
      { id: '3', name: 'dup' },
      { id: 4, name: {}, online: true, metrics: [] },
    ],
  })
  assert.deepEqual(
    nodes.map((node) => node.metrics),
    [null, null, { uptime: 500 }, null],
  )
  assert.equal(nodes[1].online, true)
  assert.equal(nodes[2].name, '<img>')
  assert.equal(nodes[3].name, '节点 4')
  assert.throws(() => parseNodes({ nodes: {} }))
})

test('ping rows retain task appearance order and preserve timeout versus 0ms', () => {
  const data = parseHistory({
    ping: [
      { task_id: 9, ts: 12, latency: null, band: [100, 50] },
      { task_id: 2, ts: 12, latency: 0, loss: 120 },
      { task_id: 9, ts: 14, latency: 10, band: [8, 12] },
      { task_id: 1, ts: 12, latency_ms: -1 },
      { task_id: 3, ts: 'bad', latency: 2 },
    ],
    probes: { '2': 'second' },
  })
  assert.deepEqual(
    pingSeries(data.ping, data.probes).map(({ id, name }) => [id, name]),
    [
      ['9', '探针 9'],
      ['2', 'second'],
      ['1', '探针 1'],
    ],
  )
  assert.equal(data.ping[0].loss, 100)
  assert.equal(data.ping[0].band, undefined)
  assert.equal(data.ping[1].latency, 0)
  assert.equal(data.ping[1].loss, 100)
  assert.deepEqual(data.ping[2].band, [8, 12])
  assert.equal(data.ping[3].latency, null)
})

test('frame decoder accepts text and gzip Blob frames', async () => {
  const frame = '{"nodes":[{"id":3}]}'
  assert.equal(await frameText(frame), frame)
  assert.equal(await frameText(new Blob([new Uint8Array(gzipSync(frame))])), frame)
  await assert.rejects(frameText(new Blob(['invalid gzip'])))
})

test('HTTP errors preserve hub text and contain proxy HTML', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('查询历史的请求太多，稍后再试\n', { status: 429 }))
  await assert.rejects(api('/api/nodes'), { message: '查询历史的请求太多，稍后再试\n' })
  t.mock.restoreAll()
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response('<html>proxy response</html>', { status: 502, headers: { 'content-type': 'text/html' } }),
  )
  await assert.rejects(api('/api/nodes'), { message: '暂时无法连接监控服务' })
  t.mock.restoreAll()
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>proxy response</html>', { status: 200 }))
  await assert.rejects(api('/api/nodes'), { message: '监控服务返回了无法读取的数据' })
})

test('public node data contains typed display fields and only recognized metrics', () => {
  const nodes = parseNodes({ nodes: [
    { id: 'a', name: 'Alpha', online: true, os: { price: 42 }, cpu_name: {}, cpu_cores: [], expires_in: 3,
      price: 42, currency: 'USD', billing_cycle: 'monthly', expires_at: '2027-01-01',
      metrics: { price: 42, cpu: 2 }, addresses: [{ address: '::1', ip: {} }] },
    ...['__proto__', 'constructor', 'prototype', '.', '..', '\ud800', Number.MAX_SAFE_INTEGER + 1].map(id => ({ id })),
  ] })
  assert.equal(nodes.length, 1)
  assert.equal(nodes[0].price, 42)
  assert.deepEqual(visitorNode(nodes[0]), { id: 'a', name: 'Alpha', online: true,
    metrics: { cpu: 2 }, addresses: [{ address: '::1' }] })
})
