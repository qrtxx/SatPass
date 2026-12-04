import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { json2satrec } from 'satellite.js'
import { compass, darkWindow, findPasses, lookAngles, makeObserver, sunEcf } from './passScan.js'

const sample = JSON.parse(readFileSync(new URL('./data/sample-gp.json', import.meta.url)))
const satrec = (id) => json2satrec(sample.find((s) => s.NORAD_CAT_ID === id))
const ALMATY = makeObserver(43.2389, 76.8897, 0.8)
const T0 = Date.parse('2026-11-05T00:00:00Z')
const DAY = 86_400_000
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not within ${tol} of ${b}`)

// From the backend (app.services.orbit.find_passes + pass_is_visible), same satellite, place and window.
const FREGAT = [
  { rise: 1793877583593.75, set: 1793879096718.75, peak: 1793878313593.75, peakEl: 19.12, visible: false, riseAz: 167.6 },
  { rise: 1793884595156.25, set: 1793886482343.75, peak: 1793885505156.25, peakEl: 59.57, visible: true, riseAz: 211.3 },
  { rise: 1793891867343.75, set: 1793893809843.75, peak: 1793892857343.75, peakEl: 74.07, visible: true, riseAz: 247.4 },
  { rise: 1793899288593.75, set: 1793901157031.25, peak: 1793900298593.75, peakEl: 58.03, visible: false, riseAz: 277.5 }, // sunlit in a dark sky only while over 3,000 km away
  { rise: 1793906722968.75, set: 1793908480781.25, peak: 1793907722968.75, peakEl: 75.93, visible: false, riseAz: 297.2 },
  { rise: 1793914112343.75, set: 1793915674218.75, peak: 1793915012343.75, peakEl: 49.01, visible: false, riseAz: 304.3 },
  { rise: 1793921580468.75, set: 1793922596718.75, peak: 1793922130468.75, peakEl: 10.07, visible: false, riseAz: 295.0 },
]

function assertSamePasses(actual, expected) {
  assert.equal(actual.length, expected.length)
  actual.forEach((p, i) => {
    const e = expected[i]
    near(p.rise, e.rise, 2000, `pass ${i} rise`)
    near(p.set, e.set, 2000, `pass ${i} set`)
    near(p.peak, e.peak, 10_000, `pass ${i} peak`) // one 10 s sample either way
    near(p.peakEl, e.peakEl, 0.2, `pass ${i} peak height`)
    near(p.riseAz, e.riseAz, 0.5, `pass ${i} rise azimuth`)
    assert.equal(p.visible, e.visible, `pass ${i} visible`)
  })
}

test('passes and visibility match the backend', () => {
  assertSamePasses(findPasses(satrec(49271), ALMATY, T0, T0 + DAY, 10), FREGAT)
  const iss = findPasses(satrec(25544), ALMATY, T0, T0 + DAY, 10)
  assert.equal(iss.length, 5) // the backend finds 5, none visible
  assert.ok(iss.every((p) => !p.visible))
})

test('darkOnly keeps only the visible passes, with the same times', () => {
  assertSamePasses(
    findPasses(satrec(49271), ALMATY, T0, T0 + DAY, 10, { darkOnly: true }),
    FREGAT.filter((p) => p.visible),
  )
})

test('a satellite as far as GPS (20,000 km up) is never visible, sunlit in a dark sky or not', () => {
  const gps = json2satrec({ ...sample.find((s) => s.NORAD_CAT_ID === 25544), MEAN_MOTION: 2.005, ECCENTRICITY: 0.001, INCLINATION: 55 })
  const passes = findPasses(gps, ALMATY, T0, T0 + 2 * DAY, 10)
  assert.ok(passes.length > 0)
  assert.ok(passes.every((p) => !p.visible))
})

test('a window with no dark sky has no visible passes', () => {
  // 05:00–09:00 UTC is 10:00–14:00 in Almaty
  assert.deepEqual(findPasses(satrec(49271), ALMATY, T0 + 5 * 3_600_000, T0 + 9 * 3_600_000, 10, { darkOnly: true }), [])
})

test('the Sun is where the backend puts it', () => {
  // backend sun_ecef at T0
  const b = { x: -142508284.96743697, y: 10234247.68072734, z: -39918516.86262572 }
  const s = sunEcf(new Date(T0))
  const cos = (s.x * b.x + s.y * b.y + s.z * b.z) / (Math.hypot(s.x, s.y, s.z) * Math.hypot(b.x, b.y, b.z))
  assert.ok(Math.acos(Math.min(1, cos)) * (180 / Math.PI) < 0.1)
  near(lookAngles(ALMATY, s).el, -17.1076, 0.1, 'sun elevation')
})

test('compass rounds halves up like the backend', () => {
  assert.equal(compass(0), 'N')
  assert.equal(compass(11.25), 'NNE')
  assert.equal(compass(359), 'N')
  assert.equal(compass(211.3), 'SSW')
})

test('darkWindow: from the next dusk to the following dawn, or from now when it is already dark', () => {
  const sunEl = (ms) => lookAngles(ALMATY, sunEcf(new Date(ms))).el
  const noon = T0 + 6 * 3_600_000 // 11:00 in Almaty
  const w = darkWindow(ALMATY, noon)
  assert.ok(w.startMs > noon && sunEl(w.startMs) < -6 && sunEl(w.startMs - 60_000) >= -6, 'starts at dusk')
  assert.ok(sunEl(w.endMs) >= -6 && sunEl(w.endMs - 60_000) < -6, 'ends at dawn')
  assert.ok(w.endMs - w.startMs > 10 * 3_600_000 && w.endMs - w.startMs < 16 * 3_600_000) // a November night
  const night = T0 - 4 * 3_600_000 // 01:00 in Almaty: already dark
  assert.equal(darkWindow(ALMATY, night).startMs, night)
})
