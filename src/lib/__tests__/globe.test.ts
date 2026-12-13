import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { shadedEarthViewport } from '../earth-relief'
import { clearSpace, dotBox, placeLabel, waypointCandidates, type LabelBox } from '../globe-labels'
import {
  clampGlobeLatitude, clampGlobeZoom, dragDeltaToViewDelta, hitArc, hitGlobe, renderGlobe,
  shouldAutoRotate, wheelZoomFactor, zoomAtPointer, type Beacon, type View,
} from '../globe-renderer'
import type { MeshLink } from '../mesh'
import type { RouteTrace } from '../routing'

for (const mode of ['raster-globe', 'liquid-globe', 'nebula-globe', 'raster-flat'] as const) {
  test(mode + ' follows the cursor in both axes at the front of the projection', () => {
    const view = { mode, width: 1100, height: 460, zoom: 1.4, lat: 35 }
    const rad = Math.PI / 180
    for (const sign of [-1, 1]) {
      const dx = sign * 5,
        dy = sign * 7
      const delta = dragDeltaToViewDelta(dx, dy, view)
      assert.equal(Math.sign(delta.lat), sign)
      assert.equal(Math.sign(delta.lon), -sign)
      const scale = Math.min(view.width / 405, view.height / 230) * view.zoom
      const radius = Math.min(view.width * 0.36, view.height * 0.385) * view.zoom
      const px =
        mode === 'raster-flat'
          ? -delta.lon * scale
          : radius * Math.cos(view.lat * rad) * Math.sin(-delta.lon * rad)
      const py = mode === 'raster-flat' ? delta.lat * scale : radius * Math.sin(delta.lat * rad)
      assert.ok(Math.abs(px - dx) < 0.01 && Math.abs(py - dy) < 0.01)
    }
  })
}

test('local drag scales with zoom on small and wide stages', () => {
  for (const mode of ['liquid-globe', 'raster-flat', 'raster-globe', 'nebula-globe'] as const) {
    for (const width of [360, 1280]) {
      const view = { width, height: 500, zoom: 1, lat: -40, mode }
      const small = dragDeltaToViewDelta(-8, 4, view),
        large = dragDeltaToViewDelta(-8, 4, { ...view, zoom: 2 })
      assert.equal(small.lon, large.lon * 2)
      assert.equal(small.lat, large.lat * 2)
      assert.ok(small.lon > 0 && small.lat > 0)
    }
  }
})

test('wheel zoom is smooth and bounded, with the same camera limits as pinch zoom', () => {
  assert.equal(wheelZoomFactor(0), 1)
  assert.ok(wheelZoomFactor(-30) > 1 && wheelZoomFactor(-30) < wheelZoomFactor(-80))
  assert.ok(Math.abs(wheelZoomFactor(40) * wheelZoomFactor(-40) - 1) < 1e-9)
  assert.equal(wheelZoomFactor(-5000), 1.35)
  assert.equal(wheelZoomFactor(5000), 0.75)
  assert.equal(clampGlobeZoom(0.4), 0.65)
  assert.equal(clampGlobeZoom(8), 4.8)
  assert.equal(clampGlobeZoom(3), 3)
  assert.equal(clampGlobeZoom(1.25), 1.25)
})

test('flat camera keeps both poles at the viewport boundary when the map fills the height', () => {
  const view = { mode: 'raster-flat', width: 390, height: 390 } as const
  assert.equal(clampGlobeLatitude(50, { ...view, zoom: 0.65 }), 0)
  const zoom = 4.8
  const scale = Math.min(view.width / 405, view.height / 230) * zoom
  const north = clampGlobeLatitude(90, { ...view, zoom })
  const south = clampGlobeLatitude(-90, { ...view, zoom })
  assert.equal(north, -south)
  assert.ok(Math.abs((90 - north) * scale - view.height / 2) < 1e-9)
})

test('wheel zoom keeps the same map coordinate under an off-center pointer', () => {
  const view = { mode: 'raster-flat', width: 750, height: 480, lon: -96, lat: 34, zoom: 2.2 } as const
  const dx = 120, dy = 22
  const next = zoomAtPointer(view, 1.35, view.width / 2 + dx, view.height / 2 - dy)
  const scale = (zoom: number) => Math.min(view.width / 405, view.height / 230) * zoom
  assert.ok(Math.abs(view.lon + dx / scale(view.zoom) - next.lon - dx / scale(next.zoom)) < 1e-9)
  assert.ok(Math.abs(view.lat + dy / scale(view.zoom) - next.lat - dy / scale(next.zoom)) < 1e-9)
})

test('wheel zoom keeps the same visible coordinate under a globe pointer', () => {
  const view = { mode: 'liquid-globe', width: 750, height: 480, lon: -96, lat: 34, zoom: 2.2 } as const
  const dx = 120, dy = 48
  const rad = Math.PI / 180
  const inverse = ({ zoom, lon, lat }: { zoom: number; lon: number; lat: number }) => {
    const radius = Math.min(view.width * 0.36, view.height * 0.385) * zoom
    const east = dx / radius, up = dy / radius
    const forward = Math.sqrt(1 - east ** 2 - up ** 2)
    return [
      lon * rad + Math.atan2(east, forward * Math.cos(lat * rad) - up * Math.sin(lat * rad)),
      Math.asin(forward * Math.sin(lat * rad) + up * Math.cos(lat * rad)),
    ]
  }
  const next = zoomAtPointer(view, 1.35, view.width / 2 + dx, view.height * 0.49 - dy)
  const before = inverse(view)
  inverse(next).forEach((angle, index) => assert.ok(Math.abs(angle - before[index]) < 1e-9))
})

test('auto-rotate runs only on an unselected globe with rotation enabled', () => {
  assert.equal(shouldAutoRotate('liquid-globe', true), true)
  assert.equal(shouldAutoRotate('liquid-globe', true, '8'), false)
  assert.equal(shouldAutoRotate('liquid-globe', false), false)
  assert.equal(shouldAutoRotate('raster-flat', true), false)
})

test('a transit tag near the edge stays inside the safe area and off its dot', () => {
  const safe = { x: 6, y: 50, width: 348, height: 270 }
  const point = { x: 9, y: 53 }
  const labels = [dotBox(point, 4.8)]
  const box = placeLabel({ width: 88, height: 16 }, waypointCandidates(point, 88, 16), safe, labels)
  assert.deepEqual(box, { x: 6, y: 77, width: 88, height: 16 })
})

function mockCanvas(labels: LabelBox[] = [], captions: string[] = [], halos: number[] = []) {
  const noop = () => {}
  const canvas = { width: 900, height: 520, getContext: () => ctx }
  const ctx: CanvasRenderingContext2D = new Proxy({
    canvas,
    measureText: (text: string) => ({ width: text.length * 6 }),
    createRadialGradient: (_x: number, _y: number, _inner: number, _cx: number, _cy: number, radius: number) => {
      halos.push(radius)
      return { addColorStop: noop }
    },
    createLinearGradient: () => ({ addColorStop: noop }),
    roundRect: (x: number, y: number, width: number, height: number) => labels.push({ x, y, width, height }),
    fillText: (text: string) => captions.push(text),
  }, { get: (target, key) => Reflect.get(target, key) ?? noop }) as unknown as CanvasRenderingContext2D
  return ctx
}

function mockCanvasDocument(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => mockCanvas().canvas } })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous)
    else Reflect.deleteProperty(globalThis, 'document')
  })
}

const testView: View = {
  width: 900, height: 520, dpr: 1, lon: 76, lat: 24, zoom: 1.7, time: 0, mode: 'raster-flat',
  light: false, motion: false, showAsn: true, accent: '#38e0ff',
}
const beacons: Beacon[] = [
  ['SIN', 'Singapore', 1.35, 103.82], ['FRA', 'Frankfurt am Main', 50.11, 8.68],
  ['AMS1', 'Amsterdam', 52.37, 4.9], ['AMS2', 'Amsterdam', 52.37, 4.9],
  ['LON', 'London', 51.51, -0.12], ['HKG', 'Hong Kong', 22.32, 114.17],
  ['DEL', 'Delhi', 28.61, 77.2],
].map(([pop, city, lat, lng], index) => ({
  node: { id: index + 1, name: String(pop), online: true, metrics: null },
  pop: String(pop), geo: { city: String(city), lat: Number(lat), lng: Number(lng) }, asn: 'AS64512',
}))

function linkBetween(from: Beacon, to: Beacon): MeshLink {
  return {
    key: `${from.node.id}→${to.node.id}`, source: from.node, target: to.node, sourceGeo: from.geo, targetGeo: to.geo,
    sourceAsn: from.asn, targetAsn: to.asn,
    probe: { name: 'Fixture mesh', id: '1', latest: 50, median: 50, loss: 0, windowLoss: 0, band: [50, 50], ts: 1, points: [] },
  }
}

function traceFor(link: MeshLink, waypoint: { city: string; lat: number; lng: number }): RouteTrace {
  return {
    key: link.key, from: link.source, to: link.target, directKm: 1, routeKm: 2, directFiberRtt: 1, measuredRtt: 50,
    reverseRtt: null, detourMs: 5, detourRatio: 2, status: 'detour', source: 'measured', corridorName: '',
    hops: [
      { ...link.sourceGeo!, rtt: 0, segmentMs: 0, isEndpoint: true },
      { ...waypoint, rtt: 25, segmentMs: 25 },
      { ...link.targetGeo!, rtt: 50, segmentMs: 25, isEndpoint: true },
    ],
  }
}

for (const mode of ['raster-flat', 'liquid-globe'] as const) {
  test(`${mode} draws single-point halos without arcs or labels when idle`, (t) => {
    mockCanvasDocument(t)
    const link = linkBetween(beacons[0], beacons[1])
    const labels: LabelBox[] = []
    const captions: string[] = []
    const halos: number[] = []
    const hits = renderGlobe(mockCanvas(labels, captions, halos), { beacons, links: [link] },
      { ...testView, mode, focus: undefined, hover: link.key, pair: link.key })
    assert.ok(hits.beacons.length > 0)
    assert.equal(halos.length, hits.beacons.length)
    assert.equal(hits.arcs.length, 0)
    assert.equal(hits.endpoints.length, 0)
    assert.ok(hits.beacons.every((beacon) => !beacon.label))
    assert.deepEqual(labels, [])
    assert.deepEqual(captions, [])
  })

  test(`${mode} limits arcs to the focused node and keeps active waypoints passive`, (t) => {
    mockCanvasDocument(t)
    const [from, to] = beacons
    const link = { ...linkBetween(from, to), targetAsn: 'AS64513', reverse: linkBetween(to, from).probe }
    const trace = traceFor(link, { city: 'Mumbai', lat: 19.08, lng: 72.88 })
    const other = linkBetween(from, beacons[5])
    const unrelated = linkBetween(to, beacons[2])
    const routes = new Map([
      [link.key, trace],
      [other.key, traceFor(other, { city: 'Bangkok', lat: 13.76, lng: 100.5 })],
    ])
    const labels: LabelBox[] = []
    const captions: string[] = []
    const ctx = mockCanvas(labels, captions)
    const hits = renderGlobe(ctx, { beacons, links: [link, other, unrelated], routes },
      { ...testView, mode, focus: String(from.node.id), light: mode === 'raster-flat',
        ...(mode === 'raster-flat' ? { hover: link.key } : { pair: link.key, hover: unrelated.key }) })
    assert.deepEqual(hits.arcs.map(({ link }) => link.key), [other.key, link.key])
    assert.ok(hits.beacons.every((beacon) => !beacon.label))
    assert.equal(hits.endpoints.length, 1)
    const waypoint = hits.endpoints.find(({ radius }) => radius === 3.6)
    assert.ok(waypoint?.box)
    assert.deepEqual(captions, ['via Mumbai', 'AS64512⇄AS64513 · 50 ms'])
    assert.ok(labels.every((box) => clearSpace(box, labels.filter((label) => label !== box), 8)))
    assert.equal(hitArc(waypoint.x, waypoint.y, hits), undefined)
    assert.equal(hitArc(waypoint.box.x + 2, waypoint.box.y + 2, hits), undefined)
    assert.equal(hitGlobe(waypoint.x, waypoint.y, hits), undefined)
    assert.equal(hitGlobe(waypoint.box.x + 2, waypoint.box.y + 2, hits), undefined)
    const beacon = hits.beacons.find(({ beam }) => beam === from)
    assert.ok(beacon)
    assert.equal(hitGlobe(beacon.x, beacon.y, hits)?.beacon, beacon.beam)
  })
}

test('fleet hits win over passive dead zones, while the visible arc stays clickable beyond them', () => {
  const link = linkBetween(beacons[0], beacons[1])
  const arcs = [{ link, points: [{ x: 10, y: 30, z: 1 }, { x: 120, y: 30, z: 1 }] }]
  const endpoints = [{ x: 34, y: 30, radius: 1.4, box: { x: 53, y: 23, width: 25, height: 10 } }]
  const beam = beacons[0]
  const idle = { beacons: [], endpoints, arcs }
  assert.equal(hitGlobe(34, 30, idle), undefined)
  assert.equal(hitGlobe(60, 30, idle), undefined)
  assert.equal(hitGlobe(95, 30, idle)?.arc, link)
  assert.equal(hitArc(34, 30, idle), undefined)
  assert.equal(hitArc(60, 30, idle), undefined)
  assert.equal(hitArc(95, 30, idle), link)
  assert.equal(hitGlobe(34, 30, { ...idle, beacons: [{ x: 34, y: 31, z: 1, beam }] })?.beacon, beam)
})

test('focused arcs show up to three compact RTT pills with 12px clearance', (t) => {
  mockCanvasDocument(t)
  const links = beacons.slice(1).map((to) => linkBetween(beacons[0], to))
  const routes = new Map(links.map((link, index) => [link.key, traceFor(link,
    { city: `Fixture waypoint ${index}`, lat: 19 + index * 4, lng: 73 + index * 5 })]))
  const view = { ...testView, width: 1400, height: 750, lon: 55, zoom: 1, mode: 'raster-globe', light: true } as const
  const labels: LabelBox[] = []
  const captions: string[] = []
  const hits = renderGlobe(mockCanvas(labels, captions), { beacons, links, routes }, { ...view, focus: '1' })
  assert.equal(hits.arcs.length, 6)
  assert.equal(hits.endpoints.length, 0)
  assert.ok(hits.beacons.every((beacon) => !beacon.label))
  assert.deepEqual(captions, Array(3).fill('50 ms'))
  assert.equal(labels.length, 3)
  assert.ok(labels.every((box) => clearSpace(box, labels.filter((label) => label !== box), 12)))
})

test('six co-located beacons near the horizon fan out within the 3D sphere', (t) => {
  mockCanvasDocument(t)
  const amsterdam = beacons[2]
  const cluster = Array.from({ length: 6 }, (_, index) => ({
    ...amsterdam, node: { ...amsterdam.node, id: index + 10 },
  }))
  const grazing = { ...amsterdam, node: { ...amsterdam.node, id: 20 }, geo: { ...amsterdam.geo, lng: 1 } }
  for (const mode of ['raster-globe', 'liquid-globe', 'nebula-globe'] as const) {
    const view = { ...testView, mode, width: 390, height: 420, zoom: 1, lat: 0, lon: 85.5 }
    const radius = Math.min(view.width * 0.36, view.height * 0.385)
    const { beacons: placed } = renderGlobe(mockCanvas(), { beacons: [...cluster, grazing], links: [] }, view)
    assert.equal(placed.length, 6)
    assert.equal(new Set(placed.map(({ x, y }) => `${x},${y}`)).size, 6)
    for (const { x, y, z } of placed) {
      assert.ok(z > 0.08 && z < 0.25)
      assert.ok(Math.hypot(x - view.width / 2, y - view.height * 0.49) <= radius - 6 + 1e-9)
    }
  }
})

test('an unmeasured pair draws both active halos without an arc', (t) => {
  mockCanvasDocument(t)
  const halos: number[] = []
  const { arcs } = renderGlobe(mockCanvas([], [], halos), { beacons: beacons.slice(0, 3), links: [] },
    { ...testView, mode: 'liquid-globe', focus: '1', peer: '2' })
  assert.deepEqual(halos, [13.5, 13.5, 8])
  assert.deepEqual(arcs, [])
})

test('beacon hit testing includes points up to 18px away', () => {
  const beam = beacons[0]
  const hits = { beacons: [{ x: 30, y: 30, z: 1, beam }], arcs: [], endpoints: [] }
  assert.equal(hitGlobe(48, 30, hits)?.beacon, beam)
  assert.equal(hitGlobe(48.01, 30, hits), undefined)
})

test('a transit tag can move farther out when co-located POPs block the nearest candidates', () => {
  const safe = { x: 6, y: 50, width: 348, height: 270 }
  const point = { x: 180, y: 150 }
  const markers = [
    dotBox(point, 4.8),
    dotBox({ x: 198, y: 135 }, 10),
    dotBox({ x: 162, y: 165 }, 10),
  ]
  const candidates = waypointCandidates(point, 88, 16)
  assert.equal(placeLabel({ width: 88, height: 16 }, candidates.slice(0, 4), safe, [...markers]), undefined)
  const box = placeLabel({ width: 88, height: 16 }, candidates, safe, [...markers])
  assert.ok(box && clearSpace(box, markers))
})

test('collapsed canvases and invalid relief geometry do no drawing and preserve the camera', () => {
  const camera = { lon: 12, lat: 20, zoom: 2 }
  const view = { ...camera, width: 0, height: 200, mode: 'raster-flat' as const }
  assert.deepEqual(zoomAtPointer(view, 1.2, 0, 20), camera)
  assert.deepEqual(dragDeltaToViewDelta(0, 4, view), { lon: 0, lat: 0 })
  const hits = renderGlobe({} as CanvasRenderingContext2D, {} as Parameters<typeof renderGlobe>[1], view as View)
  assert.deepEqual(hits, { beacons: [], endpoints: [], arcs: [] })
  for (const [lon, cx, radius, width, dpr] of [[NaN, 1, 5, 20, 1], [0, 1, 0, 20, 1],
    [0, 1, 5, 0, 1], [0, 1, 5, 20, Infinity], [0, -40, 5, 20, 1]]) {
    assert.equal(shadedEarthViewport({} as ImageData, lon, 0, cx, 1, radius, width, 20, dpr, true), null)
  }
})
