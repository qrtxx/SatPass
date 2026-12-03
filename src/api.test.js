import assert from 'node:assert/strict'
import { test } from 'node:test'
import { api, fetchCelestrakGroup, formatCountdown, mergeWarnings, parseSatelliteRecord } from './api.js'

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

test("errors say what happened online, not how to run it locally", async () => {
  const realFetch = globalThis.fetch
  try {
    // No connection at all: fetch itself throws ("Failed to fetch").
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch')
    }
    await assert.rejects(api('/satellites'), /Can't reach the server/)
    // The API is asleep or down: the host answers with its own error page, not our JSON.
    globalThis.fetch = async () => new Response('<html>Bad gateway</html>', { status: 502 })
    await assert.rejects(api('/satellites'), (e) => /try again/.test(e.message) && !/port 8000/.test(e.message) && e.status === 502)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('fetchCelestrakGroup returns the records, or says what CelesTrak answered instead', async () => {
  const realFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response('[{"NORAD_CAT_ID": 25544}]', { status: 200 })
    assert.deepEqual(await fetchCelestrakGroup('stations'), [{ NORAD_CAT_ID: 25544 }])
    globalThis.fetch = async () => new Response('GP data has not updated since your last successful download', { status: 200 })
    await assert.rejects(fetchCelestrakGroup('stations'), /no orbital data \(200\): GP data has not updated/)
    globalThis.fetch = async () => new Response('<html><body>Forbidden</body></html>', { status: 403 })
    await assert.rejects(fetchCelestrakGroup('stations'), /\(403\): Forbidden/)
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch')
    }
    await assert.rejects(fetchCelestrakGroup('stations'), /CelesTrak didn't answer/)
  } finally {
    globalThis.fetch = realFetch
  }
})
