import assert from 'node:assert/strict'
import { test } from 'node:test'
import { behindGlobe, cameraAltitude, nearestIndex, refitAltitude } from './globePick.js'

test('nearestIndex picks the closest point within the radius', () => {
  const pts = [
    { x: 100, y: 100 },
    { x: 110, y: 104 },
    { x: 300, y: 300 },
  ]
  assert.equal(nearestIndex(pts, 108, 103, 14), 1)
  assert.equal(nearestIndex(pts, 101, 100, 14), 0)
  assert.equal(nearestIndex(pts, 200, 200, 14), -1) // nothing close enough
  assert.equal(nearestIndex([{ x: NaN, y: NaN }], 0, 0, 14), -1) // unplaceable points are ignored
})

test('behindGlobe: hidden only when the globe is between the camera and the point', () => {
  const camera = { x: 0, y: 0, z: 500 } // looking at a globe of radius 100 at the origin
  assert.equal(behindGlobe(camera, { x: 0, y: 0, z: 110 }, 100), false) // facing us
  assert.equal(behindGlobe(camera, { x: 0, y: 0, z: -110 }, 100), true) // straight behind
  assert.equal(behindGlobe(camera, { x: 0, y: 150, z: -10 }, 100), false) // beside the globe, above its edge
  assert.equal(behindGlobe(camera, { x: 0, y: 90, z: -60 }, 100), true) // just behind the edge
})

test('cameraAltitude: the globe fills 80% of the shorter side', () => {
  // Apparent radius of a sphere (radius 1) seen from distance d with a vertical field of view f:
  // tan(asin(1/d)) / tan(f/2) of half the frame height.
  const filled = (alt, width, height, fov = 50) => {
    const d = 1 + alt
    const halfHeights = Math.tan(Math.asin(1 / d)) / Math.tan(((fov / 2) * Math.PI) / 180)
    return (halfHeights * height) / Math.min(width, height) // diameter as a fraction of the shorter side
  }
  for (const [w, h] of [
    [1440, 800], // wide desktop
    [800, 800], // square
    [375, 700], // phone, portrait
  ]) {
    assert.ok(Math.abs(filled(cameraAltitude(w, h), w, h) - 0.8) < 1e-9, `${w}×${h}`)
  }
  assert.ok(Math.abs(filled(cameraAltitude(1000, 600, 0.5), 1000, 600) - 0.5) < 1e-9)
})

test("refitAltitude keeps the globe fitted (and the user's zoom) when the frame changes shape", () => {
  const landscape = { width: 844, height: 290 }
  const portrait = { width: 390, height: 694 }
  const fitL = cameraAltitude(844, 290)
  const fitP = cameraAltitude(390, 694)
  assert.ok(Math.abs(refitAltitude(fitL, landscape, portrait) - fitP) < 1e-9) // fitted stays fitted
  const zoomed = (1 + fitL) / 2 - 1 // the user zoomed in to half the distance
  assert.ok(Math.abs(1 + refitAltitude(zoomed, landscape, portrait) - (1 + fitP) / 2) < 1e-9) // still half
})
