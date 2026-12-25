import test from 'node:test'
import assert from 'node:assert/strict'
import { controllerHarness, fakePower } from './helpers.mjs'

const QUIET = { graceSeconds: 0, requireUserAway: false }

test('a session parked on approval or a question is not counted as running', async (t) => {
  const h = controllerHarness(t, {
    config: { ...QUIET, action: 'none' },
    agents: [{ id: 'session-a', status: 'running' }],
  })
  const c = h.controller
  await c.tick()
  assert.deepEqual(c.snapshot('check').runningSessions, ['session-a'])

  c.markWaiting('session-a', 'approval')
  assert.deepEqual(c.snapshot('check').runningSessions, [])
  assert.deepEqual(c.snapshot('check').waitingSessions, ['session-a'])

  // Two approval waits on the same session must both close before work resumes.
  c.markWaiting('session-a', 'approval')
  c.clearWaiting('session-a', 'approval')
  assert.deepEqual(c.snapshot('check').waitingSessions, ['session-a'])
  c.clearWaiting('session-a', 'approval')
  assert.deepEqual(c.snapshot('check').waitingSessions, [])
  assert.deepEqual(c.snapshot('check').runningSessions, ['session-a'])

  c.markWaiting('session-a', 'question')
  assert.deepEqual(c.snapshot('check').waitingSessions, ['session-a'])
  c.clearWaiting('session-a', 'question')
  assert.deepEqual(c.snapshot('check').runningSessions, ['session-a'])
  assert.equal(h.power.calls.length, 0)
})

test('jobs.list seeds already-running background jobs before any event arrives', async (t) => {
  const runningJob = { id: 'job-1', status: 'running' }
  let alive = true
  const jobs = {
    list(caller) {
      if (caller !== 'session-a') return []
      return alive ? [runningJob, { id: 'job-old', status: 'completed' }] : []
    },
  }
  const h = controllerHarness(t, {
    config: { ...QUIET, action: 'none' },
    agents: [{ id: 'session-a', status: 'idle' }],
    jobs,
  })
  const c = h.controller

  await c.tick()
  assert.deepEqual(c.snapshot('check').busyJobs, ['job-1'])
  assert.equal(c.snapshot('check').idleSeconds, null)

  alive = false
  await c.tick()
  assert.deepEqual(c.snapshot('check').busyJobs, [])
  assert.equal(h.status().reason, 'grace period started')
})

test('job lifecycle events count background work as busy and settled clears it', (t) => {
  const h = controllerHarness(t, {
    config: { ...QUIET, action: 'none' },
    agents: [{ id: 'session-a', status: 'idle' }],
  })
  const c = h.controller
  c.handleJobEvent({ type: 'registered', job: { id: 'j1', status: 'running' } })
  assert.deepEqual(c.snapshot('check').busyJobs, ['j1'])
  c.handleJobEvent({ type: 'progress', job: { id: 'j1', status: 'running' } })
  assert.deepEqual(c.snapshot('check').busyJobs, ['j1'])
  c.handleJobEvent({ type: 'stopping', job: { id: 'j1', status: 'stopping' } })
  assert.deepEqual(c.snapshot('check').busyJobs, ['j1'])
  c.handleJobEvent({ type: 'settled', job: { id: 'j1', status: 'completed' } })
  assert.deepEqual(c.snapshot('check').busyJobs, [])

  const ignored = controllerHarness(t, {
    config: { ...QUIET, action: 'none', considerJobs: false },
    agents: [{ id: 'session-a', status: 'idle' }],
  })
  ignored.controller.handleJobEvent({ type: 'registered', job: { id: 'j2', status: 'running' } })
  assert.deepEqual(ignored.controller.snapshot('check').busyJobs, [])
})

test('a one-shot arm acts once after the quiet grace and is consumed before acting', async (t) => {
  const h = controllerHarness(t, {
    config: { graceSeconds: 20, requireUserAway: false, requireArm: true },
    agents: [{ id: 'session-a', status: 'idle' }],
  })
  const c = h.controller
  c.setArmed(true, 'test')
  await c.tick()
  assert.equal(c.snapshot('check').idleSeconds, 0)
  assert.equal(h.power.calls.length, 0)

  h.clock.advance(19_000)
  await c.tick()
  assert.equal(h.power.calls.length, 0)

  h.clock.advance(1_000)
  await c.tick()
  assert.deepEqual(h.power.calls, ['hibernate'])
  const acted = c.snapshot('check')
  assert.equal(acted.armed, false)
  assert.equal(acted.armedByButton, false)
  assert.equal(acted.lastAction.action, 'hibernate')
  assert.equal(acted.lastAction.dryRun, false)

  h.clock.advance(600_000)
  await c.tick()
  assert.equal(h.power.calls.length, 1, 'waking up must not arm another cycle')
})

test('disarming before the grace period ends cancels the cycle', async (t) => {
  const h = controllerHarness(t, {
    config: { graceSeconds: 20, requireUserAway: false },
    agents: [{ id: 'session-a', status: 'idle' }],
  })
  const c = h.controller
  c.setArmed(true, 'test')
  await c.tick()
  h.clock.advance(20_000)
  c.setArmed(false, 'test')
  await c.tick()
  assert.equal(h.power.calls.length, 0)
  assert.equal(c.snapshot('check').armed, false)
})

test('dry run records the intent, never runs a command, and does not consume the arm', async (t) => {
  const h = controllerHarness(t, {
    config: { ...QUIET, dryRun: true },
    agents: [{ id: 'session-a', status: 'idle' }],
  })
  const c = h.controller
  c.setArmed(true, 'test')
  await c.tick()
  await c.tick()
  assert.deepEqual(h.power.calls, [])
  const snap = c.snapshot('check')
  assert.equal(snap.armed, true)
  assert.equal(snap.lastAction.dryRun, true)
  assert.equal(snap.lastAction.action, 'hibernate')
  const firstAt = snap.lastAction.at
  await c.tick()
  assert.equal(c.snapshot('check').lastAction.at, firstAt, 'a dry run is logged once per arm')
})

test('hibernation turned off blocks without consuming the arm', async (t) => {
  const power = fakePower({ hibernate: false })
  const h = controllerHarness(t, {
    config: { ...QUIET, action: 'hibernate' },
    agents: [{ id: 'session-a', status: 'idle' }],
    power,
  })
  const c = h.controller
  c.setArmed(true, 'test')
  await c.tick()
  await c.tick()
  assert.equal(power.calls.length, 0)
  assert.match(h.status().reason, /hibernation is turned off/)
  assert.equal(c.snapshot('check').armed, true)

  power.hibernate = true
  await c.tick()
  assert.deepEqual(power.calls, ['hibernate'])
})

test('new work arriving during the hibernation probe cancels the pending action', async (t) => {
  const h = controllerHarness(t, {
    config: { ...QUIET, action: 'hibernate' },
    agents: [{ id: 'session-a', status: 'idle' }],
  })
  const c = h.controller
  c.setArmed(true, 'test')
  await c.tick()

  let release
  h.power.hibernationEnabled = () => new Promise((resolve) => { release = resolve })
  const pending = c.tick()
  h.view.agents.push({ id: 'session-b', status: 'running' })
  release(true)
  await pending

  assert.equal(h.power.calls.length, 0)
  const snap = c.snapshot('check')
  assert.deepEqual(snap.runningSessions, ['session-b'])
  assert.equal(snap.armed, true)
})

test('disarming during a slow probe also cancels the pending action', async (t) => {
  const h = controllerHarness(t, {
    config: { ...QUIET, action: 'hibernate' },
    agents: [{ id: 'session-a', status: 'idle' }],
  })
  const c = h.controller
  c.setArmed(true, 'test')
  await c.tick()

  let release
  h.power.hibernationEnabled = () => new Promise((resolve) => { release = resolve })
  const pending = c.tick()
  c.setArmed(false, 'test')
  release(true)
  await pending

  assert.equal(h.power.calls.length, 0)
  assert.equal(c.snapshot('check').armed, false)
})

test('recent keyboard or mouse input defers the action and restarts the countdown', async (t) => {
  const power = fakePower({ idleMs: 5_000 })
  const h = controllerHarness(t, {
    config: { graceSeconds: 0, requireUserAway: true, awaySeconds: 120 },
    agents: [{ id: 'session-a', status: 'idle' }],
    power,
  })
  const c = h.controller
  c.setArmed(true, 'test')
  await c.tick()
  await c.tick()
  assert.equal(power.calls.length, 0)
  assert.match(h.status().reason, /deferred: user is active/)
  assert.equal(c.snapshot('check').idleSeconds, 0)

  power.idleMs = 121_000
  await c.tick()
  assert.deepEqual(power.calls, ['hibernate'])
})

test('automatic mode waits for a first session and re-arms after a session runs again', async (t) => {
  const h = controllerHarness(t, {
    config: { ...QUIET, requireArm: false, requireActivity: true },
    agents: [],
  })
  const c = h.controller
  await c.tick()
  await c.tick()
  assert.equal(h.power.calls.length, 0)
  assert.match(h.status().reason, /no session has run since this host started/)

  const agent = { id: 'session-a', status: 'running' }
  h.view.agents.push(agent)
  await c.tick()
  assert.equal(c.snapshot('check').armed, true)
  assert.equal(h.power.calls.length, 0)

  agent.status = 'idle'
  await c.tick()
  await c.tick()
  assert.deepEqual(h.power.calls, ['hibernate'])
  assert.equal(c.snapshot('check').armed, false)

  agent.status = 'running'
  await c.tick()
  assert.equal(c.snapshot('check').armed, true)
})

test('action none only reports status and never runs a command', async (t) => {
  const h = controllerHarness(t, {
    config: { ...QUIET, action: 'none' },
    agents: [{ id: 'session-a', status: 'idle' }],
  })
  const c = h.controller
  c.setArmed(true, 'test')
  await c.tick()
  await c.tick()
  assert.equal(h.power.calls.length, 0)
  assert.match(h.status().reason, /not a power action/)
  assert.equal(c.snapshot('check').armed, true)
})

test('a failed power process is recorded as exitNote on the single action', async (t) => {
  const power = fakePower()
  power.run = (action, done) => {
    power.calls.push(action)
    done({ error: new Error('Command failed: shutdown.exe /h'), stderr: '' })
  }
  const h = controllerHarness(t, {
    config: { ...QUIET, action: 'hibernate' },
    agents: [{ id: 'session-a', status: 'idle' }],
    power,
  })
  const c = h.controller
  c.setArmed(true, 'test')
  await c.tick()
  await c.tick()
  assert.equal(power.calls.length, 1)
  assert.match(c.snapshot('check').lastAction.exitNote, /Command failed: shutdown\.exe \/h/)
  assert.equal(c.snapshot('check').armed, false)
  assert.match(h.events(), /power action process ended/)
})
