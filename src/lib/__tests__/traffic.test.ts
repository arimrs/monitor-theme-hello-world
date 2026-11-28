import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toBytes, trafficForecast } from '../traffic'
import { calibrateNodeTraffic, updateNodeQuota } from '../admin'
import type { Node } from '../types'
const node: Node = {
  id: 1,
  name: 'Test',
  online: true,
  metrics: null,
  month_rx: 40,
  month_tx: 60,
  traffic_limit: 200,
  traffic_reset_day: 31,
}
test('fractional binary units round once to a nonnegative safe integer', () => {
  assert.equal(toBytes('0.5', 'TiB'), 2 ** 39)
  assert.equal(toBytes('1.125', 'GiB'), 1207959552)
  assert.equal(toBytes('0.000000001', 'GiB'), 1)
  assert.equal(toBytes('0', 'GiB'), 0)
  for (const bad of ['', '-1', '0x10', '1e8', '100000000000000000', 'Infinity'])
    assert.throws(() => toBytes(bad, 'TiB'))
})
test('burn forecast uses elapsed time, clamps short months and handles reset day', () => {
  const f = trafficForecast(node, new Date(2028, 1, 14, 12))
  // Jan 31 to Feb 29, exactly halfway through at Feb 14 noon.
  assert.equal(f.days, 15)
  assert.equal(f.projection, 200)
  assert.equal(f.warning, 'amber')
  for (const [mode, used] of [
    ['tx', 60],
    ['rx', 40],
    ['max', 60],
    ['up', 60],
    ['down', 40],
    ['sum', 100],
  ] as const)
    assert.equal(trafficForecast({ ...node, traffic_mode: mode }).used, used)
  const reset = trafficForecast(node, new Date(2028, 1, 29))
  assert.equal(reset.days, 31)
  assert.equal(reset.projection, null)
  assert.equal(trafficForecast({ ...node, traffic_limit: 1 }, new Date(2028, 1, 14)).warning, 'red')
})
test('admin writes send only the exact changed Hub fields and reject invalid bytes and days', async (t) => {
  const calls: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push([url, init.method, JSON.parse(String(init.body))])
    return new Response(null, { status: 204 })
  })
  await calibrateNodeTraffic(8, { total_tx: 0, month_rx: toBytes('2', 'GiB') })
  await updateNodeQuota(8, { traffic_limit: 2 ** 40, traffic_mode: 'rx', traffic_reset_day: 31 })
  await assert.rejects(calibrateNodeTraffic(8, { month_tx: -1 }))
  await assert.rejects(updateNodeQuota(8, { traffic_reset_day: 32 }))
  assert.deepEqual(calls, [
    ['/api/nodes/8/traffic', 'PUT', { total_tx: 0, month_rx: 2147483648 }],
    ['/api/nodes/8', 'PUT', { traffic_limit: 2 ** 40, traffic_mode: 'rx', traffic_reset_day: 31 }],
  ])
})
