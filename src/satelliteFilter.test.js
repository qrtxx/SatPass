import assert from 'node:assert/strict'
import { test } from 'node:test'
import { constellationKey, countRows, DEFAULT_FILTER, filterRows, matches, matchesSearch, orbitKey, readFilter } from './satelliteFilter.js'

const FIELDS = ['NORAD_CAT_ID', 'OBJECT_NAME', 'MEAN_MOTION', 'ECCENTRICITY']
const ROWS = [
  [25544, 'ISS (ZARYA)', 15.49, 0.0007],
  [44713, 'STARLINK-1007', 15.06, 0.0001],
  [62000, 'HULIANWANG DIGUI-01', 13.5, 0.001],
  [41866, 'GOES 16', 1.0027, 0.0002],
  [24876, 'GPS BIIR-2 (PRN 13)', 2.0056, 0.01],
]

test('constellationKey finds the internet constellations by name', () => {
  assert.equal(constellationKey('STARLINK-1007'), 'starlink')
  assert.equal(constellationKey('HULIANWANG DIGUI-01'), 'guowang')
  assert.equal(constellationKey('ONEWEB-0012'), 'oneweb')
  assert.equal(constellationKey('ISS (ZARYA)'), null)
})

test('orbitKey: low, medium or geostationary', () => {
  assert.equal(orbitKey({ MEAN_MOTION: 15.49, ECCENTRICITY: 0.0007 }), 'low')
  assert.equal(orbitKey({ MEAN_MOTION: 2.0056, ECCENTRICITY: 0.01 }), 'medium')
  assert.equal(orbitKey({ MEAN_MOTION: 2.006, ECCENTRICITY: 0.74 }), 'medium') // Molniya counts as medium
  assert.equal(orbitKey({ MEAN_MOTION: 1.0027, ECCENTRICITY: 0.0002 }), 'geo')
})

test('hidden constellations and orbits are filtered out', () => {
  const names = (filter) => filterRows(filter, FIELDS, ROWS).map((r) => r[1])
  assert.equal(names(DEFAULT_FILTER).length, 5)
  assert.deepEqual(names({ hidden: ['starlink', 'geo'] }), ['ISS (ZARYA)', 'HULIANWANG DIGUI-01', 'GPS BIIR-2 (PRN 13)'])
  assert.equal(matches({ hidden: ['low'] }, { OBJECT_NAME: 'ISS (ZARYA)', MEAN_MOTION: 15.49, ECCENTRICITY: 0.0007 }), false)
  // "Everything else": every satellite outside the five constellations
  assert.deepEqual(names({ hidden: ['other'] }), ['STARLINK-1007', 'HULIANWANG DIGUI-01'])
})

test('countRows counts every constellation and orbit', () => {
  const c = countRows(FIELDS, ROWS)
  assert.deepEqual([c.starlink, c.guowang, c.oneweb, c.other, c.low, c.medium, c.geo], [1, 1, 0, 3, 3, 1, 1])
})

test('readFilter falls back to the default for missing or bad saved values', () => {
  assert.deepEqual(readFilter(null), DEFAULT_FILTER)
  assert.deepEqual(readFilter('{bad'), DEFAULT_FILTER)
  assert.deepEqual(readFilter('{"hidden":"starlink"}'), DEFAULT_FILTER)
  assert.deepEqual(readFilter('{"hidden":["starlink","nope"]}'), { hidden: ['starlink'] })
})

test('matchesSearch: part of the name in any case, or the exact NORAD ID, like the API', () => {
  const iss = { OBJECT_NAME: 'ISS (ZARYA)', NORAD_CAT_ID: 25544 }
  assert.ok(matchesSearch(iss, ''))
  assert.ok(matchesSearch(iss, 'zar'))
  assert.ok(matchesSearch(iss, ' 25544 '))
  assert.ok(!matchesSearch(iss, '2554')) // a NORAD ID must match exactly
  assert.ok(!matchesSearch(iss, 'hubble'))
  assert.ok(matchesSearch({ OBJECT_NAME: 'STARLINK-1007', NORAD_CAT_ID: 44713 }, '1007')) // digits in the name count too
})
