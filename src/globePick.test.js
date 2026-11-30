import assert from 'node:assert/strict'
import { test } from 'node:test'
import { behindGlobe, nearestIndex } from './globePick.js'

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
