import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampGlobeZoom, dragDeltaToViewDelta, wheelZoomFactor } from '../globe-renderer'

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
  assert.equal(clampGlobeZoom(0.4), 0.68)
  assert.equal(clampGlobeZoom(3), 2.8)
  assert.equal(clampGlobeZoom(1.25), 1.25)
})
