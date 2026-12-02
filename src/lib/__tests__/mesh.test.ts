import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BackhaulTable } from '../../components/BackhaulSection'
import { meshPlan, type Task } from '../admin'
import { backhaulRating, categoryFor, ipFamily, probeCategory, routeTag } from '../backhaul'
import { cardLatencyRows } from '../cardLatency'
import { cityRules, greatCircle, withPopCodes, nodeGeo, readMeta, unit } from '../geo'
import {
  asnFor,
  buildMesh,
  buildMeshPairs,
  backboneSpine,
  meshStats,
  latencyColor,
  matchMeshNode,
  normalizeAsn,
  probeSummaries,
  withMeshSlot,
  type Probe,
} from '../mesh'
import { parseHistory } from '../protocol'
import type { Node } from '../types'

const a: Node = {
  id: 1,
  name: 'BandWagon Host NL',
  online: true,
  metrics: null,
  country: 'NL',
  ipv4: '192.0.2.18',
}
const b: Node = { id: 2, name: 'RackNerd CA', online: true, metrics: null, country: 'CA', ipv6: '2001:db8::1' }
const c: Node = { id: 3, name: 'GreenCloud JP', online: false, metrics: null, country: 'JP' }
const nodes = [a, b, c]
const probe = (name: string, id = '7', latest: number | null = 18, loss = 0): Probe => ({
  id,
  name,
  latest,
  median: latest,
  loss,
  windowLoss: loss,
  ts: 44,
  points: [],
})

test('matching prioritizes task and name mappings, then mesh markers and complete node names', () => {
  assert.equal(matchMeshNode(probe('[MESH] RackNerd CA'), a, nodes, { '7': 3 })?.id, 3)
  assert.equal(matchMeshNode(probe('manual'), a, nodes, { manual: '2' })?.id, 2)
  assert.equal(matchMeshNode(probe('[mesh] racknerd ca'), a, nodes, {})?.id, 2)
  assert.equal(matchMeshNode(probe('connect to RackNerd CA via TCP'), a, nodes, {})?.id, 2)
  assert.equal(matchMeshNode(probe('RackNerd Canopy'), a, nodes, {}), undefined)
  assert.equal(matchMeshNode(probe(a.name), a, nodes, { '7': a.id }), undefined)
  assert.equal(matchMeshNode(probe('[MESH] RackNerd CA'), a, [...nodes, { ...b, id: 9 }], {}), undefined)
})

test('only real VPS peers produce directional links, even when external probes have known coordinates or provider names', () => {
  const external = [
    '法国 OVH',
    '德国 Hetzner',
    '新加坡 亚太',
    '美西 俄勒冈',
    '🇳🇱 TG Bot API',
    '上海电信',
    '[MESH] unknown',
  ]
  const fleet = [...nodes, { ...b, id: 6, name: 'OVH' }, { ...b, id: 7, name: 'Hetzner' }]
  const data = new Map([
    ['1', [probe('[MESH] RackNerd CA'), ...external.map((name, i) => probe(name, String(20 + i))), probe(a.name)]],
    ['2', [probe(a.name, '5', 55), { ...probe('manual', '8', 16), ts: 50 }]],
    ['3', [probe('[MESH] RackNerd CA')]],
  ])
  const links = buildMesh(fleet, data, { '2': { asn: '64500' } }, '', '{"8":1}')
  assert.deepEqual(
    links.map((link) => [link.source, link.target]),
    [
      [a, b],
      [b, a],
    ],
  )
  assert.equal(links[0].reverse?.latest, 16)
  assert.equal(links[0].sourceAsn, 'AS25820')
  assert.equal(links[0].targetAsn, 'AS64500')
  assert.deepEqual(buildMesh(fleet, new Map([['1', external.map((name) => probe(name))]]), {}, '', '{}'), [])
  assert.equal(matchMeshNode(probe(b.name), a, nodes, { '7': 999 }), undefined)
})

test('probe summaries preserve latest time, jitter, all-timeout and backend loss', () => {
  const values = probeSummaries(
    parseHistory({
      ping: [
        { task_id: 2, ts: 10, latency: 15 },
        { task_id: 2, ts: 16, latency: 24, band: [21, 55], loss: 5 },
        { task_id: 2, ts: 11, latency: 20 },
        { task_id: 1, ts: 30, latency: null },
      ],
      loss: { '2': 2.6 },
    }),
  )
  assert.deepEqual(
    [values[0].latest, values[0].median, values[0].band, values[0].loss, values[0].windowLoss],
    [24, 20, [21, 55], 5, 2.6],
  )
  assert.deepEqual([values[1].latest, values[1].median, values[1].loss], [null, null, 100])
  assert.deepEqual(
    [0, 49, 50, 120, 121, 220, 221, null].map((ms) => latencyColor(ms)),
    ['green', 'green', 'cyan', 'cyan', 'amber', 'amber', 'rose', 'red'],
  )
  assert.equal(latencyColor(4, 0.1), 'red')
})

test('duplicate tasks yield one measured link per direction and attach the chosen reverse probe', () => {
  const legacy = { ...probe('[MESH] RackNerd CA', '10', 31), ts: 120 }
  const preferred = { ...probe('[MESH] dst:2', '11', 18), ts: 118 }
  const timeout = { ...probe('[MESH] dst:2', '12', null, 100), ts: 125 }
  const reverse = probe('[MESH] dst:1', '13', 34)
  const links = buildMesh([a, b], new Map([
    ['1', [timeout, preferred, legacy]],
    ['2', [reverse]],
  ]), {}, '', '{}')
  assert.equal(links.length, 2)
  assert.equal(links[0].probe, preferred)
  assert.equal(links[0].reverse, reverse)
  assert.equal(links[1].reverse, preferred)
})

test('ASN overrides take precedence and vendor estimates are explicitly inferred', () => {
  assert.deepEqual(asnFor(a), { asn: 'AS25820', org: 'IT7 / BandWagon', inferred: true })
  assert.deepEqual(asnFor(a, { asn: 'as 00123', asnOrg: 'RIR organization' }), {
    asn: 'AS123',
    org: 'RIR organization',
    inferred: false,
  })
  assert.equal(asnFor({ ...a, name: 'Quicksrv NL' }).asn, 'AS49544')
  assert.equal(asnFor({ ...a, name: 'Quicksrv NL' }).org, 'Quicksrv')
  assert.equal(normalizeAsn('AS4294967296'), '')
  assert.equal(normalizeAsn('AS1.0'), '')
})

test('carrier, family and route labels support Chinese and English records', () => {
  const examples = [
    '🇨🇳 上海电信 IPv4',
    'Guangdong CHINA TELECOM IPv6',
    'Beijing Unicom v6',
    '广东移动 IPv4',
    'AS4134 TN',
    '🇺🇸 Google',
    '[MESH] 电信服务器',
  ]
  assert.deepEqual(examples.map(probeCategory), ['ct', 'ct', 'cu', 'cm', 'international', 'international', 'mesh'])
  assert.deepEqual(examples.map(ipFamily), [4, 6, 6, 4, null, null, null])
  const source = { ...a, public_remark: '[ CT: CN2 GIA ][CU:9929] 非 HTML' }
  assert.equal(routeTag(source, undefined, 'ct'), 'CN2 GIA')
  assert.equal(routeTag(source, { routes: { ct: '163' } }, 'ct'), '163')
  assert.equal(routeTag(source, undefined, 'cm'), '')
  assert.equal(categoryFor(probe('Alias Taiwan'), a, nodes, { '7': '2' }), 'mesh')
})

test('backhaul grades use loss, spread and offline state', () => {
  assert.equal(backhaulRating(false, []), '离线')
  assert.equal(backhaulRating(true, []), '—')
  assert.equal(backhaulRating(true, [probe('A')]), '极佳')
  assert.equal(backhaulRating(true, [probe('A', '8', 120)]), '优良')
  assert.equal(backhaulRating(true, [probe('A', '8', 200)]), '一般')
  assert.equal(backhaulRating(true, [probe('A', '8', null, 100)]), '波动')
  assert.equal(backhaulRating(true, [{ ...probe('A'), band: [1, 41] }]), '波动')
})

test('geo rule order prioritizes explicit coordinates, then rules, then real capital positions', () => {
  const rules = cityRules('# comment\nBANDWAGON|自定义|35.6|139.5\nwrong|bad|101|0')
  assert.equal(rules.length, 1)
  assert.deepEqual(nodeGeo(a, undefined, rules), { city: '自定义', lat: 35.6, lng: 139.5 })
  assert.deepEqual(nodeGeo(a, { city: 'Override', lat: 0, lng: 0 }, rules), { city: 'Override', lat: 0, lng: 0 })
  assert.equal(nodeGeo({ ...a, name: 'random', country: 'GB' }, undefined, [])?.city, 'London')
  assert.equal(nodeGeo({ ...a, name: 'random', country: 'XX' }, undefined, []), undefined)
  assert.deepEqual(readMeta('{"1":{"lat":999,"price":-15,"city":"巴黎","ip":"192.0.2.10","routes":{"ct":"163"}}}'), {
    '1': { city: '巴黎', routes: { ct: '163' } },
  })
  const point = greatCircle(unit(0, 0), unit(0, 180), 0.5)
  assert.ok(Math.abs(Math.hypot(...point) - 1) < 1e-9)
})

test('mesh provision plan reuses duplicates, brackets IPv6 and respects existing limit', () => {
  const reuse: Task = { id: 88, name: '[MESH] RackNerd CA', nodes: [1], target: '[2001:db8::1]:443', interval: 60 }
  const existing = Array.from({ length: 63 }, (_, id) => ({
    id,
    name: String(id),
    target: 'existing.example:443',
    interval: 60,
    nodes: [1],
  }))
  const plan = meshPlan(nodes, [...existing, reuse], 443)
  assert.equal(plan.assigned.get(1)?.size, 64)
  assert.deepEqual(
    plan.planned.map((item) => [item.target, item.consumerIds, item.task?.id]),
    [
      ['192.0.2.18:443', [2, 3], undefined],
      ['[2001:db8::1]:443', [3], 88],
    ],
  )
  assert.equal(
    meshPlan(
      [a, b],
      [
        ...existing,
        reuse,
        { id: 89, name: '[MESH] BandWagon Host NL', nodes: [2], target: '192.0.2.18:443', interval: 60 },
      ],
      443,
    ).planned.length,
    0,
  )
  assert.throws(() => meshPlan(nodes, [], 0))
})

test('shared mesh queue never exceeds three active reads and rejects cancelled queued jobs', async () => {
  let max = 0
  let count = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const jobs = Array.from({ length: 8 }, (_, index) =>
    withMeshSlot(async () => {
      count++
      max = Math.max(max, count)
      await gate
      count--
      return index
    }),
  )
  const controller = new AbortController()
  const cancelled = assert.rejects(withMeshSlot(async () => assert.fail('should not start'), controller.signal))
  controller.abort()
  await cancelled
  await Promise.resolve()
  assert.equal(max, 3)
  release()
  assert.deepEqual(await Promise.all(jobs), [0, 1, 2, 3, 4, 5, 6, 7])
  assert.equal(max, 3)
})

test('ID-based mesh matching uses real peer IDs and honors explicit overrides', () => {
  const fleet = [a, { ...b, id: 8 }, { ...c, id: 12, online: true }]
  for (const name of ['[MESH] dst:8', ' [mEsH] NODE #8', 'mesh-target=8', 'dst-8'])
    assert.equal(matchMeshNode(probe(name), a, fleet, {})?.id, 8)
  assert.equal(matchMeshNode(probe('[MESH] dst:12'), a, fleet, {})?.id, 12)
  assert.equal(matchMeshNode(probe('[MESH] dst:8'), a, fleet, { '7': 12 })?.id, 12)
  for (const name of ['[MESH] dst:1', '[MESH] dst:99', 'TG Bot API', '上海电信', '法国 OVH', '德国 Hetzner'])
    assert.equal(matchMeshNode(probe(name), a, fleet, {}), undefined)
})

test('undirected means, availability and minimum spanning forest use both directions', () => {
  const fleet = [a, b, { ...c, online: true }, { ...c, id: 4, name: 'Elsewhere', online: true }]
  const directional = [
    [1, 2, 10],
    [2, 1, 30],
    [1, 3, 25],
    [3, 1, 13],
    [2, 3, 1],
    [3, 2, 3],
    [3, 4, 30],
    [4, 3, 32],
    [1, 4, 80],
  ]
  const probes = new Map<string, Probe[]>()
  for (const [source, target, rtt] of directional) {
    const id = String(source)
    probes.set(id, [...(probes.get(id) ?? []), probe('[MESH] dst:' + target, String(target), rtt)])
  }
  const pairs = buildMeshPairs(buildMesh(fleet, probes, {}, '', '{}'))
  assert.equal(pairs.length, 5)
  assert.deepEqual(meshStats(pairs, 4), {
    measured: 4,
    possible: 6,
    average: (20 + 19 + 2 + 31) / 4,
    availability: 400 / 6,
  })
  assert.deepEqual(
    backboneSpine(pairs).map((p) => p.rtt),
    [2, 19, 31],
  )
  probes.set('4', [probe('[MESH] dst:3', '3', null, 100)])
  const down = buildMeshPairs(buildMesh(fleet, probes, {}, '', '{}'))
  assert.equal(meshStats(down, 4).availability, 50)
  assert.equal(backboneSpine(down).length, 2)
  assert.equal(meshStats([], 1).availability, null)
})

test('POP and provider ASN hints cover nine sample nodes, including co-located Dutch peers', () => {
  const rows = [
    ['Demo BandWagon NL', 'NL', 'AMS1', 'AS25820'],
    ['Demo Worldstream NL', 'NL', 'AMS2', 'AS49981'],
    ['Demo Quicksrv NL', 'NL', 'AMS3', 'AS49544'],
    ['Demo RackNerd CA', 'CA', 'YYZ', 'AS36352'],
    ['Demo LightLayer US', 'US', 'LAX', 'AS139317'],
    ['Demo InterServer US', 'US', 'EWR', 'AS19318'],
    ['Demo Cloudleadinn GB', 'GB', 'LON', 'AS202425'],
    ['Demo GreenCloud JP', 'JP', 'TYO', 'AS139341'],
    ['Demo Datawave SG', 'SG', 'SIN', 'AS138997'],
  ]
  const located = rows.map(([name, country], id) => {
    const node = { ...a, id, name, country }
    return { node, geo: nodeGeo(node, undefined, [])! }
  })
  assert.deepEqual(
    withPopCodes(located).map((x) => x.pop),
    rows.map((r) => r[2]),
  )
  assert.deepEqual(
    located.map((x) => asnFor(x.node).asn),
    rows.map((r) => r[3]),
  )
  assert.ok(located.every((x) => asnFor(x.node).inferred))
})

test('unlisted providers render international probes and keep inferred ASN empty', () => {
  const au: Node = { id: 41, name: 'Orchid Compute Melbourne', country: 'AU', online: true, metrics: null }
  const br: Node = { id: 42, name: 'Quartz Transit Sao Paulo', country: 'BR', online: true, metrics: null }
  const fleet = [au, br]
  assert.deepEqual(asnFor(au), { asn: '', org: '', inferred: false })
  assert.deepEqual(asnFor(br, { asn: '64512', asnOrg: 'Quartz Transit' }), {
    asn: 'AS64512', org: 'Quartz Transit', inferred: false,
  })
  const external = probe('Paris public TCP', '88', 125)
  const mesh = probe('Sao Paulo private peer check', '89', 210)
  const mapping = { '89': '42' }
  const category = (reading: Probe) => categoryFor(reading, au, fleet, mapping)
  assert.equal(category(external), 'international')
  assert.equal(category(mesh), 'mesh')
  assert.deepEqual(cardLatencyRows([], [mesh, external], category), [{ label: external.name, probe: external }])
  const html = renderToStaticMarkup(createElement(BackhaulTable, {
    nodes: fleet, peers: fleet, meta: {}, probes: new Map([['41', [external, mesh]]]), mappingText: JSON.stringify(mapping),
  }))
  assert.match(html, /Orchid Compute Melbourne/)
  assert.match(html, /Quartz Transit Sao Paulo/)
  assert.match(html, /Paris public TCP/)
  assert.match(html, /125 ms/)
  assert.match(html, /优良/)
  assert.doesNotMatch(html, /Sao Paulo private peer check/)
})
