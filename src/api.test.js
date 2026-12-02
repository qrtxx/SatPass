import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatCountdown, mergeWarnings, parseSatelliteRecord } from './api.js'

test('formatCountdown', () => {
  assert.equal(formatCountdown(0), 'now')
  assert.equal(formatCountdown(-5000), 'now') // already started
  assert.equal(formatCountdown(4 * 60_000), 'in 4 min')
  assert.equal(formatCountdown((2 * 60 + 14) * 60_000), 'in 2 h 14 min')
  assert.equal(formatCountdown(30_000), 'in 1 min') // rounds up, so never "in 0 min"
})

test('mergeWarnings folds the per-satellite stale-data warnings into one', () => {
  assert.deepEqual(
    mergeWarnings([
      'CSS (TIANHE): orbit data is 26 days old, times may be off by a minute or more',
      'ISS (ZARYA): orbit data is 27 days old, times may be off by a minute or more',
      'OLD SAT: orbit data is 40 days old, skipped',
    ]),
    [
      'Orbit data is 26–27 days old for 2 satellites (CSS (TIANHE), ISS (ZARYA)); times may be off by a minute or more.',
      'OLD SAT: orbit data is 40 days old, skipped',
    ],
  )
  assert.deepEqual(mergeWarnings(['ISS (ZARYA): orbit data is 26 days old, times may be off by a minute or more']), [
    'ISS (ZARYA): orbit data is 26 days old, times may be off by a minute or more',
  ]) // one alone stays as it is
  assert.deepEqual(mergeWarnings([]), [])
})

test("parseSatelliteRecord accepts one record, or CelesTrak's one-element array", () => {
  const rec = { OBJECT_NAME: 'ISS (ZARYA)', NORAD_CAT_ID: 25544 }
  assert.deepEqual(parseSatelliteRecord(JSON.stringify(rec)), rec)
  assert.deepEqual(parseSatelliteRecord(JSON.stringify([rec])), rec) // what CelesTrak's JSON format looks like
  assert.throws(() => parseSatelliteRecord('not json'), /isn't valid JSON/)
  assert.throws(() => parseSatelliteRecord(JSON.stringify([rec, rec])), /one satellite at a time/)
})
