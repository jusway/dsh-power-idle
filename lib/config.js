/**
 * Defaults and normalization for the single `power-idle` config row.
 *
 * The bundle patch inserts a row without config, so every field below must be
 * optional. DSH validates and merges config before calling `apply`; this module
 * only guards the values the controller must be able to trust (booleans,
 * timings, action spelling).
 */

export const DEFAULTS = Object.freeze({
  enabled: true,
  action: 'hibernate',
  graceSeconds: 300,
  dryRun: false,
  requireArm: true,
  ignoreHumanWaits: true,
  considerJobs: true,
  requireActivity: true,
  requireUserAway: true,
  awaySeconds: 120,
  tickSeconds: 5,
})

const MAX_SECONDS = 7 * 24 * 60 * 60

/** Fill omitted fields, coerce the booleans, and leave timings for resolveOptions. */
export function normalizeConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const result = {}
  for (const key of Object.keys(DEFAULTS)) {
    const fallback = DEFAULTS[key]
    const value = Object.prototype.hasOwnProperty.call(source, key) ? source[key] : fallback
    result[key] = typeof fallback === 'boolean' ? bool(value, fallback) : value
  }
  return result
}

/** Convert config once so snapshot, timer, and tick use the same numbers. */
export function resolveOptions(raw) {
  const config = normalizeConfig(raw)
  const rawAction = config.action === undefined || config.action === null ? DEFAULTS.action : config.action
  return {
    config,
    action: String(rawAction).trim().toLowerCase(),
    graceMs: seconds(config.graceSeconds, DEFAULTS.graceSeconds) * 1000,
    awayMs: seconds(config.awaySeconds, DEFAULTS.awaySeconds) * 1000,
    tickMs: Math.max(1, seconds(config.tickSeconds, DEFAULTS.tickSeconds)) * 1000,
  }
}

function bool(value, fallback) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === 'true' || text === '1' || text === 'yes' || text === 'on') return true
    if (text === 'false' || text === '0' || text === 'no' || text === 'off') return false
  }
  return fallback
}

function seconds(value, fallback) {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value))
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return Math.min(parsed, MAX_SECONDS)
}
