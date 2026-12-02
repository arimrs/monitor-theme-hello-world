import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capitals } from '../../data/capitals'
import { cityNameEn, cityRules, countryNameEn, formatGeoLocation, lookupCity, nodeGeo, readMeta, withPopCodes } from '../geo'
import { buildFleetTopology, type Probe } from '../mesh'
import { buildRouteMap } from '../routing'
import type { MetaMap, Node } from '../types'

test('English regions and locations avoid repeating a city-state or an existing country suffix', () => {
  assert.equal(countryNameEn(' jp '), 'Japan')
  assert.equal(countryNameEn('uk'), 'United Kingdom')
  assert.equal(countryNameEn('ZZ'), '')
  assert.equal(formatGeoLocation('Singapore', 'SG'), 'Singapore')
  assert.equal(formatGeoLocation('香港', 'HK'), 'Hong Kong')
  assert.equal(formatGeoLocation('东京', 'JP'), 'Tokyo, Japan')
  assert.equal(formatGeoLocation('Amsterdam, Netherlands', 'NL'), 'Amsterdam, Netherlands')
  assert.equal(formatGeoLocation('San Jose', 'US'), 'San Jose, United States')
  assert.equal(formatGeoLocation(undefined, 'NL'), 'Netherlands')
  assert.equal(cityNameEn('  Frankfurt am Main  '), 'Frankfurt')
  assert.equal(formatGeoLocation('Frankfurt am Main, Germany', 'DE'), 'Frankfurt, Germany')
})

test('Chinese city matches, configured aliases and capital fallbacks display English while keeping POP codes', () => {
  const node: Node = { id: 1, name: '日本 大阪', country: 'JP', online: true, metrics: null }
  const geo = nodeGeo(node, undefined, [])!
  assert.equal(geo.city, 'Osaka')
  assert.equal(withPopCodes([{ node, geo }])[0].pop, 'KIX')
  assert.equal(nodeGeo({ ...node, name: 'Test Edge', country: 'DE' }, undefined, [])?.city, 'Berlin')
  assert.equal(nodeGeo(node, { city: '东京', lat: 35.6, lng: 139.5 }, [])?.city, 'Tokyo')
  assert.equal(nodeGeo(node, undefined, cityRules('大阪|新加坡|1.35|103.82'))?.city, 'Singapore')
  assert.equal(nodeGeo({ ...node, name: 'Test Edge' }, { lat: 1, lng: 2 }, [])?.city, 'Custom')
  assert.ok(Object.values(capitals).every(([city]) => !/\p{Script=Han}/u.test(city)))
})

const fleet: Node[] = [
  { id: 1, name: 'Orchid Relay', country: 'US', online: true, metrics: null },
  { id: 2, name: 'Secaucus Relay', country: 'US', online: true, metrics: null },
  { id: 3, name: 'Tokyo Relay', country: 'JP', online: true, metrics: null },
  { id: 4, name: 'Amsterdam Relay', country: 'NL', online: true, metrics: null },
]
const probe = (target: number, rtt: number): Probe => ({
  id: String(target), name: `[MESH] dst:${target}`, latest: rtt, median: rtt,
  ts: 1, loss: 0, windowLoss: 0, points: [],
})
const evidence = new Map([
  ['1', [probe(2, 58), probe(3, 101), probe(4, 129)]],
  ['2', [probe(1, 58)]], ['3', [probe(1, 101)]], ['4', [probe(1, 129)]],
])
const washington = { city: 'Washington, DC', lat: 38.9072, lng: -77.0369 } as const
const losAngeles = { city: 'Los Angeles', lat: 34.0522, lng: -118.2437 } as const

test('bidirectional RTTs to Secaucus, Tokyo and Amsterdam correct Washington to Los Angeles throughout the topology', () => {
  const cases: MetaMap[] = [
    {},
    { '1': washington },
    { '1': { ...washington, geoSource: 'ip' } },
    { '1': { city: 'Sydney', lat: -33.8688, lng: 151.2093, geoSource: 'ip' } },
  ]
  for (const meta of cases) {
    const { geography, links } = buildFleetTopology(fleet, evidence, meta, '', '{}')
    const geo = geography.get('1')!
    assert.deepEqual(geo, losAngeles)
    assert.equal(withPopCodes([{ node: fleet[0], geo }])[0].pop, 'LAX')
    assert.equal(formatGeoLocation(geo.city, 'US'), 'Los Angeles, United States')
    const forward = links.find((link) => link.source.id === 1 && link.target.id === 2)!
    assert.equal(forward.sourceGeo, geo)
    assert.equal(links.find((link) => link.source.id === 2)?.targetGeo, geo)
    const trace = buildRouteMap(links, meta, '{}').get(forward.key)!
    assert.equal(trace.hops[0].city, 'Los Angeles')
    assert.equal(trace.hops.at(-1)?.city, 'Secaucus')
    assert.ok(trace.directKm > 3800 && trace.detourMs < 20)
  }
})

test('manual coordinates and sparse or one-way measurements leave the assigned city in place', () => {
  const manual = { '1': { ...washington, geoSource: 'manual' } } satisfies MetaMap
  assert.deepEqual(buildFleetTopology(fleet, evidence, manual, '', '{}').geography.get('1'), washington)
  const onePeer = new Map([['1', evidence.get('1')!], ['3', evidence.get('3')!]])
  assert.deepEqual(buildFleetTopology(fleet, onePeer, {}, '', '{}').geography.get('1'), washington)
  const inflated = new Map(evidence)
  inflated.set('1', [probe(2, 58), probe(3, 151), probe(4, 129)])
  inflated.set('3', [probe(1, 151)])
  assert.deepEqual(buildFleetTopology(fleet, inflated, {}, '', '{}').geography.get('1'), washington)
})

test('mesh ports round trip only as integers within the TCP port range', () => {
  const meta = Object.fromEntries([1, 65535, 0, 65536, 80.5, '22', null].map((meshPort, id) => [id, { meshPort }]))
  assert.deepEqual(readMeta(JSON.stringify(meta)), {
    0: { meshPort: 1 }, 1: { meshPort: 65535 }, 2: {}, 3: {}, 4: {}, 5: {}, 6: {},
  })
})

test('global metro aliases normalize to English and carry stable POP codes', () => {
  const metros = [
    ['AU', '澳洲 墨尔本', 'Melbourne', 'MEL'],
    ['NZ', '奥克兰', 'Auckland', 'AKL'],
    ['FR', '法国 马赛', 'Marseille', 'MRS'],
    ['PL', 'Warszawa', 'Warsaw', 'WAW'],
    ['FI', '赫尔辛基', 'Helsinki', 'HEL'],
    ['SE', 'Göteborg', 'Gothenburg', 'GOT'],
    ['CH', 'Zürich', 'Zurich', 'ZRH'],
    ['IT', 'Milano', 'Milan', 'MIL'],
    ['ES', '巴塞罗那', 'Barcelona', 'BCN'],
    ['KR', '서울', 'Seoul', 'ICN'],
    ['IN', 'मुंबई', 'Mumbai', 'BOM'],
    ['BR', 'São Paulo', 'Sao Paulo', 'SAO'],
    ['CL', '圣地亚哥', 'Santiago', 'SCL'],
    ['AR', '布宜诺斯艾利斯', 'Buenos Aires', 'BUE'],
    ['AE', 'دبي', 'Dubai', 'DXB'],
    ['TR', 'İstanbul', 'Istanbul', 'IST'],
    ['RU', 'Москва', 'Moscow', 'MOW'],
    ['CN', '深圳', 'Shenzhen', 'SZX'],
    ['TW', '臺北', 'Taipei', 'TPE'],
  ]
  const located = metros.map(([country, city], id) => {
    const node = { ...fleet[0], id, name: 'Quartz Compute', country }
    return { node, geo: nodeGeo(node, { city }, [])! }
  })
  assert.deepEqual(withPopCodes(located).map(({ geo, pop }) => [geo.city, pop]), metros.map((r) => r.slice(2)))
  const generic = { ...fleet[0], name: 'Compute for Projects', country: 'AU' }
  assert.equal(nodeGeo(generic, undefined, [])?.city, 'Sydney')
})

test('RTT evidence corrects GeoIP beacons for arbitrary Australian, Brazilian and French providers', () => {
  const cases = [
    { country: 'AU', wrong: 'Sydney', city: 'Perth', anchors: [['AU', 'Melbourne', 41], ['SG', 'Singapore', 56]] },
    { country: 'BR', wrong: 'Fortaleza', city: 'Sao Paulo', anchors: [['BR', 'Sao Paulo', 3], ['AR', 'Buenos Aires', 26]] },
    { country: 'FR', wrong: 'Montreal', city: 'Marseille', anchors: [['GB', 'London', 17], ['IT', 'Milan', 9]] },
  ] as const
  for (const { country, wrong, city, anchors } of cases) {
    const nodes = [
      { ...fleet[0], name: 'Orchid Compute', country },
      ...anchors.map(([country, city], index) => ({ ...fleet[index + 1], name: `Quartz ${city}`, country })),
    ]
    const meta = { '1': { ...lookupCity(wrong)!, geoSource: 'ip' } } satisfies MetaMap
    const measurements = new Map<string, Probe[]>([
      ['1', anchors.map(([, , rtt], i) => probe(i + 2, rtt))],
      ...anchors.map(([, , rtt], i): [string, Probe[]] => [String(i + 2), [probe(1, rtt)]]),
    ])
    const { geography, links } = buildFleetTopology(nodes, measurements, meta, '', '{}')
    assert.equal(geography.get('1')?.city, city)
    assert.ok(links.filter(({ source }) => source.id === 1).every(({ sourceGeo }) => sourceGeo?.city === city))
  }
})
