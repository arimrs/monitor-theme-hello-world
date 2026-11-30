import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arcLabelCandidates, clearSpace, dotBox, placeLabel, popCandidates, waypointCandidates } from '../globe-labels'
import { clampGlobeLatitude, clampGlobeZoom, dragDeltaToViewDelta, shouldAutoRotate, wheelZoomFactor, zoomAtPointer } from '../globe-renderer'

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

test('transit tags and nearby POP labels reserve space before a route pill is placed', () => {
  const safe = { x: 6, y: 50, width: 348, height: 270 }
  const waypoint = { x: 180, y: 150 }
  const beacon = { x: 200, y: 150 }
  const labelled = [dotBox(waypoint, 4.8), dotBox(beacon, 10)]
  const transitTag = placeLabel({ width: 94, height: 16 }, waypointCandidates(waypoint, 94, 16), safe, labelled)
  const popTag = placeLabel({ width: 52, height: 18 }, popCandidates(beacon, 52, 18, false), safe, labelled)
  assert.ok(transitTag && popTag)
  assert.ok(popTag.x > beacon.x, 'try the right when the left is blocked by the waypoint')

  const previous = [...labelled]
  const samples = [{ point: waypoint, normal: { x: 0, y: 1 } }]
  const pill = placeLabel({ width: 100, height: 20 }, arcLabelCandidates(samples, 100, 20, [0, -18, 18, -32, 32]), safe, labelled)
  assert.ok(pill)
  assert.ok(clearSpace(pill, previous))
  assert.equal(placeLabel({ width: 100, height: 20 }, arcLabelCandidates(samples, 100, 20, [0]), safe, labelled), undefined)
})

test('a transit tag near the edge stays inside the safe area and off its dot', () => {
  const safe = { x: 6, y: 50, width: 348, height: 270 }
  const point = { x: 9, y: 53 }
  const labels = [dotBox(point, 4.8)]
  const box = placeLabel({ width: 88, height: 16 }, waypointCandidates(point, 88, 16), safe, labels)
  assert.deepEqual(box, { x: 6, y: 63, width: 88, height: 16 })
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
