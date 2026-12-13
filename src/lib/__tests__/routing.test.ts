import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lookupCity } from '../geo'
import type { MeshLink } from '../mesh'
import {
  buildRouteMap,
  computeRouteTrace,
  directFiberBaselineMs,
  haversineKm,
  parseRouteHops,
} from '../routing'
import type { Geo, Node } from '../types'

const amsterdam = { city: 'Amsterdam', lat: 52.3676, lng: 4.9041 }
const tokyo = { city: 'Tokyo', lat: 35.6762, lng: 139.6503 }
const newYork = { city: 'New York', lat: 40.7128, lng: -74.006 }
const node = (id: number, name: string, country: string): Node => ({
  id,
  name,
  country,
  online: true,
  metrics: null,
})
const nl = node(1, amsterdam.city, 'NL')
const jp = node(2, tokyo.city, 'JP')
const us = node(3, newYork.city, 'US')

function link(source: Node, target: Node, sourceGeo: Geo, targetGeo: Geo, latest: number | null): MeshLink {
  return {
    key: JSON.stringify([String(source.id), String(target.id)]),
    source,
    target,
    sourceGeo,
    targetGeo,
    sourceAsn: '',
    targetAsn: '',
    probe: { id: '1', name: 'mesh', latest, median: latest, loss: 0, windowLoss: 0, ts: 1, points: [] },
  }
}

test('haversine handles equal points and the antimeridian; the fiber baseline is RTT', () => {
  assert.equal(haversineKm(amsterdam, amsterdam), 0)
  assert.ok(Math.abs(haversineKm({ lat: 0, lng: 179 }, { lat: 0, lng: -179 }) - 222.39) < 0.01)
  assert.ok(Math.abs(haversineKm({ lat: 0, lng: 0 }, { lat: 90, lng: 0 }) - 10_007.54) < 0.01)
  assert.equal(haversineKm(amsterdam, tokyo), haversineKm(tokyo, amsterdam))
  assert.deepEqual([0, 50, 1000, 9250].map(directFiberBaselineMs), [1, 1, 14, 96.5])
})

test('RTT distinguishes direct paths, cable corridors, detours and pending measurements', () => {
  const readings = [100, 130, 190, null].map((rtt) => link(nl, jp, amsterdam, tokyo, rtt))
  const traces = readings.map((entry) => computeRouteTrace(entry, readings, {}, {}))
  assert.deepEqual(
    traces.map((trace) => trace?.status),
    ['direct', 'cable', 'detour', 'pending'],
  )
  assert.deepEqual([traces[0]?.hops.length, traces[3]?.hops.length], [2, 2])
  for (const trace of [traces[1], traces[2]]) {
    assert.ok(trace && trace.hops.length > 2 && trace.routeKm > trace.directKm)
    assert.equal(trace.hops[0].rtt, 0)
    assert.equal(trace.hops.at(-1)?.rtt, trace.measuredRtt)
    for (const [i, hop] of trace.hops.entries()) {
      const previous = trace.hops[i - 1]?.rtt ?? 0
      assert.ok(hop.rtt >= previous)
      assert.ok(Math.abs(hop.segmentMs - (hop.rtt - previous)) < 0.01)
    }
  }
})

test('fleet RTTs matching a two-leg route favor the corresponding transit corridor', () => {
  const main = link(nl, jp, amsterdam, tokyo, 130)
  const leg1 = link(nl, us, amsterdam, newYork, 75)
  const leg2 = link(us, jp, newYork, tokyo, 55)
  const inferred = computeRouteTrace(main, [main, leg1], {}, {})
  const withBothLegs = computeRouteTrace(main, [main, leg1, leg2], {}, {})
  assert.ok(inferred?.corridorName.startsWith('欧亚'))
  assert.ok(withBothLegs && withBothLegs.corridorName.startsWith('欧美'))
  assert.ok(withBothLegs.hops.some((hop) => hop.city === 'New York' && !hop.isEndpoint))
})

test('valid measured hops override inference and take priority over legacy directional keys', () => {
  const main = link(nl, jp, amsterdam, tokyo, 180)
  const measured = [
    { ...amsterdam, country: ' nl ', rtt: 0 },
    {
      city: ' Measured hub ',
      country: 'us',
      lat: '40.71',
      lng: -74,
      ixp: ' IX ',
      asn: ' AS123 ',
      rtt: 92.55,
    },
    { ...tokyo, rtt: 91 },
  ]
  const raw = JSON.stringify({
    '1->2': [...measured, { city: 'invalid', lat: null, lng: 0 }, { city: 'invalid', lat: 0, lng: 181 }],
    '1-2': [amsterdam, tokyo],
    '2->1': [tokyo, { city: '', lat: 0, lng: 0 }],
  })
  const parsed = parseRouteHops(raw)
  assert.deepEqual(Object.keys(parsed), ['1->2', '1-2'])
  assert.deepEqual(parsed['1->2'][1], {
    city: 'Measured hub',
    country: 'US',
    lat: 40.71,
    lng: -74,
    ixp: 'IX',
    asn: 'AS123',
    rtt: 92.55,
  })
  for (const invalid of [undefined, '', '{bad', '[]', 'null']) assert.deepEqual(parseRouteHops(invalid), {})
  const reverse = link(jp, nl, tokyo, amsterdam, 182)
  const routes = buildRouteMap([main, reverse], {}, raw)
  const trace = routes.get(main.key)
  assert.equal(trace?.source, 'measured')
  assert.deepEqual(
    trace.hops.map((hop) => hop.city),
    ['Amsterdam', 'Measured hub', 'Tokyo'],
  )
  assert.deepEqual(
    trace.hops.map((hop) => hop.rtt),
    [0, 92.6, 92.6],
  )
  assert.equal(trace.measuredRtt, 180)
  assert.equal(routes.get(reverse.key)?.source, 'inferred')
  assert.equal(
    buildRouteMap([main], {}, JSON.stringify({ '1-2': measured })).get(main.key)?.source,
    'measured',
  )
})

test('global inferred corridors traverse the South Pacific, South Atlantic and Indian Ocean', () => {
  const examples = [
    ['US', 'Los Angeles', 'NZ', 'Auckland', 165, ['Sydney']],
    ['BR', 'Sao Paulo', 'FR', 'Paris', 150, ['Miami', 'New York']],
    ['FR', 'Paris', 'IN', 'Delhi', 125, ['Marseille', 'Dubai', 'Mumbai']],
    ['TR', 'Istanbul', 'IN', 'Chennai', 115, ['Dubai', 'Mumbai']],
    ['AU', 'Melbourne', 'IN', 'Chennai', 145, ['Sydney', 'Perth', 'Singapore', 'Mumbai']],
  ] as const
  for (const [from, origin, to, destination, rtt, expected] of examples) {
    const a = node(5, 'Quartz Transit', from)
    const b = node(6, 'Orchid Compute', to)
    const sourceGeo = lookupCity(origin)!
    const targetGeo = lookupCity(destination)!
    const forward = computeRouteTrace(link(a, b, sourceGeo, targetGeo, rtt), [], {}, {})!
    const reverse = computeRouteTrace(link(b, a, targetGeo, sourceGeo, rtt), [], {}, {})!
    const mids = forward.hops.filter(({ isEndpoint }) => !isEndpoint)
    assert.ok(forward.status === 'cable' || forward.status === 'detour', `${origin} → ${destination}`)
    assert.ok(expected.every((city) => mids.some((hop) => hop.city === city)), forward.corridorName)
    assert.deepEqual(reverse.hops.map(({ city }) => city), forward.hops.map(({ city }) => city).reverse())
    assert.ok(forward.hops.every(({ city, ixp }) => city && ixp && !/\p{Script=Han}/u.test(`${city} ${ixp}`)))
    const dubai = mids.find(({ city }) => city === 'Dubai')
    if (dubai) assert.equal(dubai.ixp, 'Middle East IX / DXB')
  }
})

test('reserved route dictionary keys are discarded', () => {
  const hops = [{ city: 'Berlin', lat: 52, lng: 13 }, { city: 'London', lat: 51, lng: 0 }]
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    assert.deepEqual(parseRouteHops(JSON.stringify({ [key]: hops })), {})
  }
})
