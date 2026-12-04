import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { azElOf, localFrame, lookDirection, placeDots, toCartesian, ZOOM_STEP, zoomSpeedFor } from './globeView.js'

// three-globe's polar-to-3D conversion (radius 100), as globe.getCoords() does it.
function getCoords(lat, lng, alt = 0) {
  const phi = ((90 - lat) * Math.PI) / 180
  const theta = ((90 - lng) * Math.PI) / 180
  const r = 100 * (1 + alt)
  return { x: r * Math.sin(phi) * Math.cos(theta), y: r * Math.cos(phi), z: r * Math.sin(phi) * Math.sin(theta) }
}
const vec = (c) => new THREE.Vector3(c.x, c.y, c.z)
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} is not ${b}`)

test('localFrame: up, north and east at the location, at right angles', () => {
  const f = localFrame(getCoords, 43.24, 76.89)
  const p = vec(getCoords(43.24, 76.89))
  near(f.p.distanceTo(p), 0, 'the point')
  near(f.up.dot(f.north), 0, 'up·north')
  near(f.up.dot(f.east), 0, 'up·east')
  near(f.north.dot(f.east), 0, 'north·east')
  assert.ok(vec(getCoords(43.25, 76.89)).sub(p).dot(f.north) > 0, 'north is towards higher latitude')
  assert.ok(vec(getCoords(43.24, 76.9)).sub(p).dot(f.east) > 0, 'east is towards higher longitude')
  assert.ok(vec(getCoords(43.24, 76.89, 0.1)).sub(p).dot(f.up) > 0, 'up is away from the centre')
})

test('lookDirection: azimuth from north towards east, elevation above the horizon', () => {
  const f = localFrame(getCoords, 43.24, 76.89)
  near(lookDirection(f, 0, 0).dot(f.north), 1, 'north on the horizon')
  near(lookDirection(f, 90, 0).dot(f.east), 1, 'east on the horizon')
  near(lookDirection(f, 123, 90).dot(f.up), 1, 'straight up')
})

test('azElOf undoes lookDirection, near the poles too', () => {
  for (const [lat, lng] of [
    [43.24, 76.89],
    [-33.9, 151.2],
    [89.995, 10],
  ]) {
    const f = localFrame(getCoords, lat, lng)
    for (const [az, el] of [
      [0, 10],
      [180, 45],
      [271.5, 80],
    ]) {
      const back = azElOf(f, lookDirection(f, az, el))
      near(back.az, az, `azimuth at ${lat}`)
      near(back.el, el, `elevation at ${lat}`)
    }
  }
})

test('toCartesian matches the globe', () => {
  const [x, y, z] = toCartesian(43.24, 76.89, 0.06)
  const c = getCoords(43.24, 76.89, 0.06)
  near(x, c.x, 'x')
  near(y, c.y, 'y')
  near(z, c.z, 'z')
})

test('placeDots moves each dot from a to b over the step, a little past b if late, never before a', () => {
  const dots = [{ a: [0, 0, 0], b: [10, 20, 30] }]
  const out = new Float32Array(3)
  placeDots(dots, 1000, 3000, 2000, out)
  assert.deepEqual([...out], [5, 10, 15])
  placeDots(dots, 1000, 3000, 0, out)
  assert.deepEqual([...out], [0, 0, 0])
  placeDots(dots, 1000, 3000, 9000, out) // late: stops half a step past b
  assert.deepEqual([...out], [15, 30, 45])
  placeDots(dots, 3000, 3000, 3000, out) // the first positions: nothing to move between yet
  assert.deepEqual([...out], [0, 0, 0])
})

test('zoomSpeedFor: one notch takes a fifth off the height above the surface, near or far', () => {
  for (const height of [0.5, 10, 100, 2500]) {
    const d = 100 + height
    near(d * 0.95 ** zoomSpeedFor(d, 100) - 100, height * ZOOM_STEP, 'height after a notch')
  }
  near(30 * 0.95 ** zoomSpeedFor(30, 0), 30 * ZOOM_STEP, 'around a satellite')
})
