import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  bucketLossTone,
  cardLatencyRows,
  lossLabel,
  lossTone,
  parseCardLatencyRules,
  rttStats,
  rttTone,
  summarizeLatency,
} from '../cardLatency'
import type { Ping } from '../types'

const task = (id: string, name: string) => ({ id, name })
const ping = (ts: number, latency: number | null, loss?: number): Ping => ({ task_id: 19, ts, latency, loss })

test('parses multiline and comma-delimited rules, skips empty targets and caps entries at six', () => {
  assert.deepEqual(
    parseCardLatencyRules(' 电信 = 上海电信\r\n联通=北京联通，德国=19, HKG\n = \n=22,移动=广东移动, over'),
    [
      { label: '电信', target: '上海电信' },
      { label: '联通', target: '北京联通' },
      { label: '德国', target: '19' },
      { label: undefined, target: 'HKG' },
      { label: undefined, target: '22' },
      { label: '移动', target: '广东移动' },
    ],
  )
  assert.deepEqual(parseCardLatencyRules(' ,\n= , display='), [])
})

test('exact task IDs win over substring collisions and unlabeled rules use the matched name', () => {
  const misleading = task('1', '19 HKG-west')
  const byId = task('19', 'Frankfurt IPv6')
  const probes = [misleading, byId]
  assert.deepEqual(cardLatencyRows(parseCardLatencyRules('德国=19, hKg, 缺失=90, 98'), probes), [
    { label: '德国', probe: byId },
    { label: misleading.name, probe: misleading },
    { label: '缺失', probe: undefined },
    { label: '98', probe: undefined },
  ])
})

test('smart defaults order Shanghai Telecom, Guangdong Mobile, Beijing Unicom and Apple IPv4', () => {
  const bjTelecom = task('4', '北京电信 IPv4')
  const shTelecom = task('2', 'CN 上海电信 IPv4')
  const gdMobile = task('3', 'CN 广东移动 IPv4')
  const bjUnicom = task('5', 'CN 北京联通 IPv4')
  const appleV6 = task('6', 'Apple IPv6')
  const appleV4 = task('7', 'Apple Static')
  assert.deepEqual(
    cardLatencyRows([], [bjTelecom, bjUnicom, appleV6, gdMobile, task('1', '[MESH] 电信'), shTelecom, appleV4]),
    [
      { label: '电信', probe: shTelecom },
      { label: '移动', probe: gdMobile },
      { label: '联通', probe: bjUnicom },
      { label: 'Apple Static', probe: appleV4 },
    ],
  )
})

test('public fallback preserves hub ordering, excludes marked and explicitly mapped mesh tasks', () => {
  const probes = [
    task('m', '[MESH] dst:2'),
    task('1', 'HKG'),
    task('2', 'Peer'),
    task('3', 'AMS'),
    task('4', 'FRA'),
    task('5', 'NYC'),
  ]
  const rows = cardLatencyRows([], probes, (probe) =>
    ['m', '2'].includes(probe.id) ? 'mesh' : 'international',
  )
  assert.deepEqual(
    rows.map(({ probe }) => probe?.id),
    ['1', '3', '4'],
  )
  assert.deepEqual(
    cardLatencyRows([], [probes[0]]).map(({ label }) => label),
    ['电信', '移动', '联通'],
  )
})

test('20 aligned chronological buckets retain gaps, collapse samples and distinguish timeout from no data', () => {
  const points = [ping(1200, null), ping(1080, 80, 0), ping(0, 30), ping(1090, 100, 10), ping(60, 50)]
  const summary = summarizeLatency(points, 60)
  assert.equal(summary.buckets.length, 20)
  assert.deepEqual(summary.buckets.slice(-3), [
    { ts: 1080, rtt: 80, loss: 0 },
    { ts: 1090, rtt: 100, loss: 10 },
    { ts: 1200, rtt: null, loss: 100 },
  ])
  assert.equal(summary.buckets[0]?.rtt, 50)
  assert.equal(summary.buckets[1], undefined)
  assert.equal(summary.latest, null)
  assert.equal(summary.loss, 27.5)
  assert.equal(points[0].ts, 1200)
  const merged = summarizeLatency([ping(120, 60), ping(150, 80, 10), ping(180, 100)], 60)
  assert.deepEqual(merged.buckets.at(-1), { ts: 180, rtt: 90, loss: 5 })
})

test('infers sample cadence and calculates extrema and mean absolute successive jitter', () => {
  const result = summarizeLatency([
    { ...ping(30, 80), band: [70, 93] },
    ping(90, 110),
    ping(60, 100),
    ping(120, null),
    ping(150, 90),
  ])
  assert.equal(result.buckets.slice(-5).filter(Boolean).length, 5)
  assert.deepEqual([result.min, result.avg, result.max, result.jitter, result.loss], [70, 95, 110, 15, 20])
  assert.deepEqual(rttStats([null, null]), { min: null, max: null, avg: null, jitter: null })
  const empty = summarizeLatency()
  assert.equal(empty.buckets.length, 20)
  assert.ok(empty.buckets.every((bucket) => bucket === undefined))
  assert.equal(empty.latest, undefined)
  assert.equal(empty.loss, undefined)
})

test('RTT, aggregate loss and bucket loss use independent threshold boundaries', () => {
  assert.deepEqual([undefined, null, 79.9, 80, 180, 180.1].map(rttTone), [
    'empty',
    'bad',
    'good',
    'warn',
    'warn',
    'bad',
  ])
  assert.deepEqual([undefined, 0, 1, 1.1, 5, 5.1].map(lossTone), [
    'empty',
    'low',
    'low',
    'warn',
    'warn',
    'bad',
  ])
  assert.deepEqual([undefined, 0, 0.1, 10, 10.1, 100].map(bucketLossTone), [
    'empty',
    'good',
    'warn',
    'warn',
    'bad',
    'bad',
  ])
  assert.equal(lossLabel(0), '0.0%')
})

test('fractional left edge and nonfinite telemetry preserve the valid window', () => {
  const result = summarizeLatency([ping(0, 0), ping(6.999999999999999, 8),
    ping(Infinity, 1), ping(NaN, 2), ping(7, NaN), ping(8, Infinity)], 0.35)
  assert.equal(result.buckets[0]?.rtt, 0)
  assert.equal(rttStats([1e308, 1e308]).avg, 1e308)
  assert.equal(rttStats([1e308, 0, 1e308]).jitter, 1e308)
  assert.equal(result.latest, 8)
  assert.equal(result.avg, 4)
  assert.equal(summarizeLatency([ping(0, 4), ping(7, 9)], 0.35).avg, 9)
})
