import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { orbitShape } from './orbit.js'
import { orbitRing, positionAt, subsolarPoint, terminator, toSatrec } from './propagate.js'

const iss = JSON.parse(readFileSync(new URL('./data/sample-gp.json', import.meta.url))).find((s) => s.NORAD_CAT_ID === 25544)
const T0 = new Date('2026-11-05T00:00:00Z')
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`)
const rad = (d) => (d * Math.PI) / 180

// Great-circle angle between two { lat, lng } points, in degrees.
function angle(a, b) {
  const c = Math.sin(rad(a.lat)) * Math.sin(rad(b.lat)) + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(a.lng - b.lng))
  return (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI
}

test('ISS position matches the backend SGP4', () => {
  // backend app.services.orbit.subpoint at T0 → (-51.00765, -157.48223, 434.959 km)
  const p = positionAt(toSatrec(iss), T0)
  near(p.lat, -51.0076, 0.05)
  near(p.lng, -157.4822, 0.05)
  near(p.altKm, 434.96, 1)
})

test('orbit ring is a closed loop at ISS altitude reaching its inclination', () => {
  const ring = orbitRing(toSatrec(iss), T0)
  assert.equal(ring.length, 181)
  near(ring[0].lat, ring[180].lat, 0.5)
  assert.ok(ring.every((p) => p.altKm > 370 && p.altKm < 460))
  near(Math.max(...ring.map((p) => Math.abs(p.lat))), 51.6, 0.5)
})

test('positionAt returns null when SGP4 cannot propagate', () => {
  assert.equal(positionAt(toSatrec({ ...iss, ECCENTRICITY: 1.2 }), T0), null) // not a closed orbit
  assert.equal(positionAt(toSatrec({ ...iss, BSTAR: 5 }), new Date('2026-12-30T00:00:00Z')), null) // decayed by then
})

test('subsolar point at the June solstice', () => {
  near(subsolarPoint(new Date('2026-06-21T08:24:00Z')).lat, 23.44, 0.1)
})

test('terminator is 90° from the subsolar point', () => {
  const date = new Date('2026-11-30T10:00:00Z')
  const sun = subsolarPoint(date)
  for (const p of terminator(date)) near(angle(p, sun), 90, 0.01)
})

test('orbitShape still gives ISS heights', () => {
  const { perigeeKm, apogeeKm } = orbitShape(iss)
  assert.ok(perigeeKm > 380 && perigeeKm < apogeeKm && apogeeKm < 440)
})
