import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_COUNTDOWN_SECONDS,
  countdownSnapshot,
  isCountdownDue,
  isValidCountdown,
  startCountdown,
} from '../lib/countdown.js'
import { controllerHarness, fakePower } from './helpers.mjs'

const QUIET = { graceSeconds: 0, requireUserAway: false }

test('countdown values accept whole seconds up to seven days and expose a JSON snapshot', () => {
  assert.equal(isValidCountdown(1), true)
  assert.equal(isValidCountdown(MAX_COUNTDOWN_SECONDS), true)
  for (const value of [0, -1, 1.5, '60', NaN, Infinity, MAX_COUNTDOWN_SECONDS + 1, null]) {
    assert.equal(isValidCountdown(value), false, String(value))
  }

  const startedAt = Date.UTC(2026, 11, 25, 12, 0, 0)
  const timer = startCountdown(90, startedAt)
  assert.deepEqual(countdownSnapshot(timer, startedAt), {
    startedAt: new Date(startedAt).toISOString(),
    dueAt: new Date(startedAt + 90_000).toISOString(),
    durationSeconds: 90,
    remainingSeconds: 90,
    due: false,
  })
  assert.equal(isCountdownDue(timer, timer.dueAt - 1), false)
  assert.equal(isCountdownDue(timer, timer.dueAt), true)
  assert.equal(countdownSnapshot(timer, timer.dueAt - 1).remainingSeconds, 1)
  assert.deepEqual(countdownSnapshot(timer, timer.dueAt + 5_000), {
    startedAt: new Date(startedAt).toISOString(),
    dueAt: new Date(startedAt + 90_000).toISOString(),
    durationSeconds: 90,
    remainingSeconds: 0,
    due: true,
  })
  assert.equal(countdownSnapshot(null, startedAt), null)
})

test('a countdown waits for its deadline and the normal quiet grace, then acts once', async (t) => {
  const h = controllerHarness(t, { config: { graceSeconds: 20, requireUserAway: false }, agents: [] })
  const c = h.controller

  assert.equal(c.setTimer(60, 'test'), true)
  let snap = c.snapshot('check')
  assert.equal(snap.timer.durationSeconds, 60)
  assert.equal(snap.timer.remainingSeconds, 60)
  assert.equal(snap.timer.due, false)

  await c.tick()
  assert.equal(h.power.calls.length, 0)
  assert.match(h.status().reason, /waiting for the countdown/)

  h.clock.advance(59_000)
  await c.tick()
  snap = c.snapshot('check')
  assert.equal(snap.timer.remainingSeconds, 1)
  assert.equal(snap.timer.due, false)
  assert.equal(h.power.calls.length, 0)

  h.clock.advance(1_000)
  await c.tick()
  snap = c.snapshot('check')
  assert.equal(snap.timer.due, true)
  assert.equal(snap.timer.remainingSeconds, 0)
  assert.equal(h.status().reason, 'grace period started')
  assert.equal(h.power.calls.length, 0)

  h.clock.advance(19_000)
  await c.tick()
  assert.equal(h.power.calls.length, 0)
  h.clock.advance(1_000)
  await c.tick()
  assert.deepEqual(h.power.calls, ['hibernate'])
  snap = c.snapshot('check')
  assert.equal(snap.timer, null)
  assert.equal(snap.armed, false)
  assert.equal(snap.lastAction.trigger, 'timer')

  h.clock.advance(600_000)
  await c.tick()
  assert.equal(h.power.calls.length, 1, 'the countdown is consumed by its one action')
})

test('work at the deadline and a new background job both postpone the countdown', async (t) => {
  const agent = { id: 'session-a', status: 'running' }
  const h = controllerHarness(t, {
    config: { graceSeconds: 20, requireUserAway: false },
    agents: [agent],
  })
  const c = h.controller
  c.setTimer(30, 'test')

  await c.tick()
  h.clock.advance(30_000)
  await c.tick()
  assert.equal(h.power.calls.length, 0)

  agent.status = 'idle'
  await c.tick()
  assert.equal(h.status().reason, 'grace period started')

  c.handleJobEvent({ type: 'registered', job: { id: 'job-1', status: 'running' } })
  await c.tick()
  assert.equal(h.power.calls.length, 0)
  assert.equal(c.snapshot('check').idleSeconds, null)
  assert.equal(c.snapshot('check').timer.due, true)

  c.handleJobEvent({ type: 'settled', job: { id: 'job-1', status: 'completed' } })
  await c.tick()
  assert.equal(h.status().reason, 'grace period started')
  h.clock.advance(20_000)
  await c.tick()
  assert.deepEqual(h.power.calls, ['hibernate'])
})

test('canceling a due countdown during the slow hibernation probe aborts the action', async (t) => {
  const h = controllerHarness(t, { config: QUIET, agents: [] })
  const c = h.controller
  c.setTimer(30, 'test')
  await c.tick()
  h.clock.advance(30_000)
  await c.tick()

  let release
  h.power.hibernationEnabled = () => new Promise((resolve) => { release = resolve })
  const pending = c.tick()
  c.setTimer(null, 'test')
  release(true)
  await pending

  assert.equal(h.power.calls.length, 0)
  assert.equal(c.snapshot('check').timer, null)
  assert.equal(c.snapshot('check').armed, false)
})

test('a due countdown waits for the keyboard and mouse to stay idle', async (t) => {
  const power = fakePower({ idleMs: 5_000 })
  const h = controllerHarness(t, {
    config: { graceSeconds: 0, requireUserAway: true, awaySeconds: 120 },
    agents: [],
    power,
  })
  const c = h.controller
  c.setTimer(10, 'test')
  await c.tick()
  h.clock.advance(10_000)
  await c.tick()
  await c.tick()

  assert.equal(power.calls.length, 0)
  assert.match(h.status().reason, /deferred: user is active/)
  assert.equal(c.snapshot('check').timer.due, true)
  assert.equal(c.snapshot('check').idleSeconds, 0)

  power.idleMs = 121_000
  await c.tick()
  assert.deepEqual(power.calls, ['hibernate'])
  assert.equal(c.snapshot('check').timer, null)
})

test('a timer and the idle arm supersede each other instead of racing', async (t) => {
  const h = controllerHarness(t, { config: QUIET, agents: [] })
  const c = h.controller

  c.setArmed(true, 'test')
  assert.equal(c.snapshot('check').armed, true)
  c.setTimer(120, 'test')
  assert.equal(c.snapshot('check').armed, false)
  assert.equal(c.snapshot('check').timer.durationSeconds, 120)

  c.setTimer(60, 'test')
  assert.equal(c.snapshot('check').timer.durationSeconds, 60)
  assert.equal(c.snapshot('check').timer.remainingSeconds, 60)

  c.setArmed(true, 'test')
  assert.equal(c.snapshot('check').armed, true)
  assert.equal(c.snapshot('check').timer, null)
})

test('a timer is explicit intent in automatic mode and is not lost to background activity', async (t) => {
  const agent = { id: 'session-a', status: 'running' }
  const h = controllerHarness(t, {
    config: { ...QUIET, requireArm: false, requireActivity: true },
    agents: [],
  })
  const c = h.controller
  c.setTimer(60, 'test')
  h.view.agents.push(agent)
  await c.tick()
  assert.equal(c.snapshot('check').armed, false, 'automatic arming must not undercut the deadline')

  agent.status = 'idle'
  await c.tick()
  h.clock.advance(60_000)
  await c.tick()
  await c.tick()
  assert.deepEqual(h.power.calls, ['hibernate'])
  assert.equal(c.snapshot('check').timer, null)
})

test('dry run logs a due countdown once and leaves it pending until canceled', async (t) => {
  const h = controllerHarness(t, { config: { ...QUIET, dryRun: true }, agents: [] })
  const c = h.controller
  c.setTimer(10, 'test')
  await c.tick()
  h.clock.advance(10_000)
  await c.tick()
  await c.tick()
  await c.tick()

  assert.deepEqual(h.power.calls, [])
  assert.equal(c.snapshot('check').timer.due, true)
  assert.equal(c.snapshot('check').lastAction.dryRun, true)
  assert.equal(c.snapshot('check').lastAction.trigger, 'timer')
  assert.equal(h.events().match(/dry run: would perform/g)?.length, 1)

  c.setTimer(null, 'test')
  assert.equal(c.snapshot('check').timer, null)
})

test('a countdown blocked by disabled hibernation stays due until it can act', async (t) => {
  const power = fakePower({ hibernate: false })
  const h = controllerHarness(t, { config: QUIET, agents: [], power })
  const c = h.controller
  c.setTimer(10, 'test')
  await c.tick()
  h.clock.advance(10_000)
  await c.tick()
  await c.tick()
  assert.equal(power.calls.length, 0)
  assert.match(h.status().reason, /hibernation is turned off/)
  assert.equal(c.snapshot('check').timer.due, true)

  power.hibernate = true
  await c.tick()
  assert.deepEqual(power.calls, ['hibernate'])
  assert.equal(c.snapshot('check').timer, null)
})

test('invalid countdown values do not alter an active timer', (t) => {
  const h = controllerHarness(t, { config: QUIET, agents: [] })
  const c = h.controller
  assert.equal(c.setTimer(30, 'test'), true)
  for (const value of [0, -1, 1.5, '60', null, undefined, MAX_COUNTDOWN_SECONDS + 1]) {
    if (value === null) continue
    assert.equal(c.setTimer(value, 'test'), false, String(value))
  }
  assert.equal(c.snapshot('check').timer.durationSeconds, 30)
})
