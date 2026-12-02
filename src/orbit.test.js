import assert from 'node:assert/strict'
import { test } from 'node:test'
import { orbitClass } from './orbit.js'

test('orbitClass names the kind of orbit', () => {
  assert.equal(orbitClass({ MEAN_MOTION: 15.4918, ECCENTRICITY: 0.0007 }), 'LEO') // ISS, ~420 km
  assert.equal(orbitClass({ MEAN_MOTION: 2.0056, ECCENTRICITY: 0.01 }), 'MEO') // GPS, ~20,200 km
  assert.equal(orbitClass({ MEAN_MOTION: 1.0027, ECCENTRICITY: 0.0002 }), 'GEO') // geostationary, ~35,786 km
  assert.equal(orbitClass({ MEAN_MOTION: 2.006, ECCENTRICITY: 0.74 }), 'HEO') // Molniya
})
