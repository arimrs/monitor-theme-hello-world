import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  currentMonthKey,
  parseTrafficLedger,
  mergeLedgers,
  reconcileTrafficLedger,
  summarizeFleetTraffic,
  applyCalibratedTrafficToLedger,
} from '../trafficLedger'
import { UNGROUPED } from '../protocol'
import type { Node } from '../types'
const now = new Date('2026-11-30T15:59:59Z'),
  later = new Date(+now + 1000)
const a: Node = {
  id: 'a',
  name: 'A',
  online: true,
  metrics: null,
  group: 'East',
  month_rx: 5,
  month_tx: 7,
  total_rx: 13,
  total_tx: 19,
}
const b: Node = {
  id: 2,
  name: 'B',
  online: false,
  metrics: { month_rx: 8, month_tx: 11, total_rx: 17, total_tx: 23 },
}
const initial = reconcileTrafficLedger({ nodes: {} }, [a, b], true, now).ledger
const retired = reconcileTrafficLedger(initial, [a], true, now)
test('directional fleet totals include node and metric counters', () => {
  assert.deepEqual(summarizeFleetTraffic(initial, [a, b], null, now), {
    monthRx: 13,
    monthTx: 18,
    monthTotal: 31,
    totalRx: 30,
    totalTx: 42,
    allTimeTotal: 72,
    retiredCount: 0,
    retiredTotalBytes: 0,
    retiredMonthBytes: 0,
  })
})
test('deletion and counter reset preserve observed bytes and unchanged snapshots keep identity', () => {
  assert.ok(retired.retiredChanged && retired.ledger.nodes[2].retired)
  const s = summarizeFleetTraffic(retired.ledger, [a], null, now)
  assert.deepEqual(
    [s.monthTotal, s.allTimeTotal, s.retiredCount, s.retiredMonthBytes, s.retiredTotalBytes],
    [31, 72, 1, 19, 40],
  )
  assert.equal(reconcileTrafficLedger(retired.ledger, [{ ...a, total_rx: 0 }], true, now).ledger, retired.ledger)
  for (const [nodes, loaded] of [
    [[], true],
    [[a], false],
  ] as const)
    assert.equal(reconcileTrafficLedger(initial, [...nodes], loaded, now).ledger, initial)
})
test('UTC+8 rollover drops previous-month archive bytes and preserves lifetime history', () => {
  assert.equal(currentMonthKey(later), '2026-12')
  const live = { ...a, month_rx: 1, month_tx: 1 }
  const book = reconcileTrafficLedger(retired.ledger, [live], true, later).ledger
  const s = summarizeFleetTraffic(book, [live], null, later)
  assert.deepEqual([s.monthTotal, s.allTimeTotal, s.retiredMonthBytes], [2, 72, 0])
})
test('baseline applies globally and groups scope retired and active directions', () => {
  const book = { ...retired.ledger, baselineRx: 100, baselineTx: 120 }
  assert.equal(summarizeFleetTraffic(book, [a], null, now).allTimeTotal, 292)
  assert.equal(summarizeFleetTraffic(book, [a], 'East', now).allTimeTotal, 32)
  assert.equal(summarizeFleetTraffic(book, [], UNGROUPED, now).allTimeTotal, 40)
})
test('calibration explicitly lowers selected counters', () => {
  const book = applyCalibratedTrafficToLedger(initial, 'a', { total_rx: 2, month_tx: 3 })
  assert.deepEqual([book.nodes.a.totalRx, book.nodes.a.monthTx, book.nodes.a.totalTx], [2, 3, 19])
})
test('safe parsing and per-direction ledger merge across different periods', () => {
  assert.deepEqual(parseTrafficLedger('invalid'), { nodes: {} })
  const local = parseTrafficLedger(
    JSON.stringify({
      ...initial,
      baselineRx: 9,
      nodes: { a: { ...initial.nodes.a, totalRx: 1e30, monthRx: -4, monthKey: '2026-12', retired: true } },
    }),
  )
  const merged = mergeLedgers({ ...initial, baselineRx: 0 }, local)
  assert.deepEqual(
    [
      merged.baselineRx,
      merged.nodes.a.totalRx,
      merged.nodes.a.monthRx,
      merged.nodes.a.monthKey,
      merged.nodes.a.retired,
    ],
    [0, Number.MAX_SAFE_INTEGER, 0, '2026-12', true],
  )
})

test('ledger lookup distinguishes inherited properties from real node entries', () => {
  const node = { ...a, id: 'toString' }
  const empty = { nodes: {} }
  assert.equal(summarizeFleetTraffic(empty, [node], null, now).allTimeTotal, 32)
  assert.equal(applyCalibratedTrafficToLedger(empty, node.id, { total_rx: 7 }), empty)
  for (const id of ['__proto__', 'constructor', 'prototype']) {
    assert.deepEqual(parseTrafficLedger({ nodes: { [id]: initial.nodes.a } }).nodes, {})
  }
})
