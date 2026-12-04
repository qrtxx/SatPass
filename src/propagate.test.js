import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { orbitShape } from './orbit.js'
import { dateInputValue, hoursOf, orbitRing, positionAt, propagateAll, rowsToSatrecs, subsolarPoint, sunTimeFrom, terminator, toSatrec } from './propagate.js'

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
  const end = ring.at(-1)
  near(ring[0].lat, end.lat, 1e-6) // closed: SGP4's drift over the revolution is spread along the ring
  near(ring[0].lng, end.lng, 1e-6)
  const start = positionAt(toSatrec(iss), T0)
  near(ring[0].lat, start.lat, 1e-6) // and it starts exactly at the satellite
  near(ring[0].lng, start.lng, 1e-6)
  assert.ok(ring.every((p) => p.altKm > 370 && p.altKm < 460))
  near(Math.max(...ring.map((p) => Math.abs(p.lat))), 51.6, 0.5)
})

test('orbit ring points are at most half a degree apart, on an elliptical orbit too', () => {
  const molniya = { ...iss, MEAN_MOTION: 2.006, ECCENTRICITY: 0.72, INCLINATION: 63.4, ARG_OF_PERICENTER: 270, BSTAR: 0 }
  for (const sat of [iss, molniya]) {
    const ring = orbitRing(toSatrec(sat), T0)
    const unit = ({ lat, lng }) => [Math.cos(rad(lat)) * Math.cos(rad(lng)), Math.cos(rad(lat)) * Math.sin(rad(lng)), Math.sin(rad(lat))]
    const widest = Math.max(
      ...ring.slice(1).map((p, i) => {
        const [u, v] = [unit(ring[i]), unit(p)]
        return Math.acos(Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])) / rad(1)
      }),
    )
    assert.ok(widest <= 0.51, `${sat.OBJECT_NAME}: ${widest}° between points`)
  }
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

test('rowsToSatrecs turns the API rows into SGP4 records, skipping broken ones', () => {
  const all = JSON.parse(readFileSync(new URL('./data/sample-gp.json', import.meta.url)))
  const fields = ['NORAD_CAT_ID', 'OBJECT_NAME', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT']
  const rows = all.map((s) => fields.map((f) => s[f]))
  rows.push([99999, 'BROKEN', 'not a date', 'x'])
  const { ids, names, satrecs, failed } = rowsToSatrecs(fields, rows)
  assert.equal(ids.length, all.length)
  assert.equal(satrecs.length, all.length)
  assert.equal(names[ids.indexOf(25544)], 'ISS (ZARYA)')
  assert.equal(failed, 1)
})

test('propagateAll matches positionAt and marks failures with NaN', () => {
  const recs = [toSatrec(iss), toSatrec({ ...iss, ECCENTRICITY: 1.2 })]
  const out = propagateAll(recs, T0)
  assert.ok(out instanceof Float32Array && out.length === 6)
  const p = positionAt(recs[0], T0)
  near(out[0], p.lat, 1e-3)
  near(out[1], p.lng, 1e-3)
  near(out[2], p.altKm, 0.01)
  assert.ok(Number.isNaN(out[3]) && Number.isNaN(out[4]) && Number.isNaN(out[5]))
})


test('sunTimeFrom builds the local moment the Time panel shows, and reads back', () => {
  const t = sunTimeFrom('2026-06-21', 14.5)
  assert.deepEqual([t.getFullYear(), t.getMonth(), t.getDate(), t.getHours(), t.getMinutes()], [2026, 5, 21, 14, 30])
  assert.equal(dateInputValue(t), '2026-06-21')
  assert.equal(hoursOf(t), 14.5)
  assert.equal(hoursOf(sunTimeFrom('2026-12-31', 23.75)), 23.75)
})
