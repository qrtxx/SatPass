import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatCountdown } from './api.js'

test('formatCountdown', () => {
  assert.equal(formatCountdown(0), 'now')
  assert.equal(formatCountdown(-5000), 'now') // already started
  assert.equal(formatCountdown(4 * 60_000), 'in 4 min')
  assert.equal(formatCountdown((2 * 60 + 14) * 60_000), 'in 2 h 14 min')
  assert.equal(formatCountdown(30_000), 'in 1 min') // rounds up, so never "in 0 min"
})
