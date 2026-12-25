/**
 * Pure one-shot countdown state and snapshot helpers.
 *
 * The controller owns the countdown's lifetime; this module only validates
 * durations and turns the stored deadline into a JSON-safe view for the UI.
 */

export const MAX_COUNTDOWN_SECONDS = 7 * 24 * 60 * 60

export function isValidCountdown(seconds) {
  return Number.isInteger(seconds) && seconds >= 1 && seconds <= MAX_COUNTDOWN_SECONDS
}

export function startCountdown(seconds, now) {
  return {
    startedAt: now,
    dueAt: now + seconds * 1000,
    durationSeconds: seconds,
  }
}

export function isCountdownDue(timer, now) {
  return timer !== null && now >= timer.dueAt
}

export function countdownSnapshot(timer, now) {
  if (timer === null) return null
  const remainingMs = Math.max(0, timer.dueAt - now)
  return {
    startedAt: new Date(timer.startedAt).toISOString(),
    dueAt: new Date(timer.dueAt).toISOString(),
    durationSeconds: timer.durationSeconds,
    remainingSeconds: Math.ceil(remainingMs / 1000),
    due: remainingMs === 0,
  }
}
