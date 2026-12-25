import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULTS, normalizeConfig, resolveOptions } from '../lib/config.js'

test('omitted config uses the documented defaults', () => {
  assert.deepEqual(normalizeConfig(undefined), { ...DEFAULTS })
  assert.deepEqual(normalizeConfig(null), { ...DEFAULTS })
  assert.deepEqual(normalizeConfig({}), { ...DEFAULTS })
})

test('boolean fields accept readable and numeric spellings, bad values fall back', () => {
  const config = normalizeConfig({
    enabled: 'off',
    dryRun: '0',
    requireArm: 'on',
    considerJobs: 0,
    requireActivity: 'nonsense',
  })
  assert.equal(config.enabled, false)
  assert.equal(config.dryRun, false)
  assert.equal(config.requireArm, true)
  assert.equal(config.considerJobs, false)
  assert.equal(config.requireActivity, DEFAULTS.requireActivity)
})

test('timing and action normalization are bounded and predictable', () => {
  const options = resolveOptions({
    action: '  SleEp ',
    graceSeconds: '12.5',
    awaySeconds: -1,
    tickSeconds: 0,
  })
  assert.equal(options.action, 'sleep')
  assert.equal(options.graceMs, 12_500)
  assert.equal(options.awayMs, DEFAULTS.awaySeconds * 1000)
  assert.equal(options.tickMs, 1000)
  assert.equal(resolveOptions({ action: null }).action, 'hibernate')
  assert.equal(resolveOptions({ graceSeconds: 1e9 }).graceMs, 7 * 24 * 60 * 60 * 1000)
})
