import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { apply } from '../index.js'
import { createFakeContext, fakeResponse, makeTempDir } from './helpers.mjs'

const OWNER = { principal: { kind: 'owner' } }

function withProfile(t, dir) {
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = dir
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
  })
}

function readStatus(dir) {
  return JSON.parse(readFileSync(join(dir, 'plugin-data', 'dsh-power-idle', 'status.json'), 'utf8'))
}

test('index.js wires routes, listeners, job events, and the human-wait waterfall', async (t) => {
  const dir = makeTempDir(t)
  withProfile(t, dir)
  const agent = { id: 'session-a', status: 'running' }
  let jobListener
  let jobFilter
  const jobs = {
    events: {
      subscribe(filter, listener) {
        jobFilter = filter
        jobListener = listener
        return () => { jobListener = undefined }
      },
    },
  }
  const fixture = createFakeContext({ agents: { list: () => [agent] }, jobs })
  t.after(() => fixture.dispose())
  const ctx = fixture.ctx

  apply(ctx, {
    action: 'none',
    tickSeconds: 3600,
    graceSeconds: 300,
    requireUserAway: true,
  })

  const routes = fixture.services.webServer.routes
  assert.deepEqual(routes.map((route) => route.path).sort(), [
    '/dsh-power-idle/arm',
    '/dsh-power-idle/status',
    '/dsh-power-idle/timer',
  ])
  for (const route of routes) {
    assert.equal(route.kind, 'exact')
    assert.equal(route.auth, 'required')
    assert.equal(typeof route.handler, 'function')
  }
  for (const event of ['agent/status', 'agent/disposed', 'approval/request', 'user-questions/request']) {
    assert.equal(ctxListeners(fixture, event).length, 1, event)
  }
  assert.deepEqual(jobFilter, { owners: 'all' })
  assert.equal(typeof jobListener, 'function')
  assert.equal(readStatus(dir).reason, 'activated')

  // The real registered status handler reaches the same controller snapshot.
  const statusRoute = routes.find((route) => route.path === '/dsh-power-idle/status')
  const statusRes = fakeResponse()
  statusRoute.handler({ method: 'GET', headers: {} }, statusRes, OWNER)
  assert.equal(statusRes.statusCode, 200)
  assert.equal(statusRes.json().enabled, true)

  // An approval or a question parks the running session, then releases it.
  const statusEvent = ctxListeners(fixture, 'agent/status')[0]
  statusEvent({ agent, status: 'running' })
  assert.deepEqual(readStatus(dir).runningSessions, ['session-a'])

  for (const event of ['approval/request', 'user-questions/request']) {
    const listener = ctxListeners(fixture, event)[0]
    let release
    const pending = listener({ agent }, () => new Promise((resolve) => { release = resolve }))
    assert.deepEqual(readStatus(dir).waitingSessions, ['session-a'], event)
    assert.deepEqual(readStatus(dir).runningSessions, [], event)
    release({})
    await pending
    assert.deepEqual(readStatus(dir).waitingSessions, [], event)
    assert.deepEqual(readStatus(dir).runningSessions, ['session-a'], event)
  }

  // Background job subscription events reach busyJobs.
  jobListener({ type: 'registered', job: { id: 'job-1', status: 'running' } })
  assert.deepEqual(readStatus(dir).busyJobs, ['job-1'])
  jobListener({ type: 'settled', job: { id: 'job-1', status: 'completed' } })
  assert.deepEqual(readStatus(dir).busyJobs, [])

  // The real arm route also reaches the controller.
  const armRoute = routes.find((route) => route.path === '/dsh-power-idle/arm')
  const armRes = fakeResponse()
  const req = Readable.from([Buffer.from(JSON.stringify({ armed: true }))])
  req.method = 'POST'
  req.headers = { 'content-type': 'application/json', 'x-dsh-power-idle': '1' }
  armRoute.handler(req, armRes, OWNER)
  await armRes.ended
  assert.equal(armRes.statusCode, 200)
  assert.equal(armRes.json().armed, true)

  // The real timer handler reaches the same controller and supersedes the arm.
  const timerRoute = routes.find((route) => route.path === '/dsh-power-idle/timer')
  const timerRes = fakeResponse()
  const timerReq = Readable.from([Buffer.from(JSON.stringify({ seconds: 60 }))])
  timerReq.method = 'POST'
  timerReq.headers = { 'content-type': 'application/json', 'x-dsh-power-idle': '1' }
  timerRoute.handler(timerReq, timerRes, OWNER)
  await timerRes.ended
  assert.equal(timerRes.statusCode, 200)
  assert.equal(timerRes.json().timer.durationSeconds, 60)
  assert.equal(timerRes.json().armed, false)
})

test('a disabled plug-in still registers routes and stays completely inert', (t) => {
  const dir = makeTempDir(t)
  withProfile(t, dir)
  let subscribed = false
  const jobs = {
    events: {
      subscribe() {
        subscribed = true
        return () => {}
      },
    },
  }
  const fixture = createFakeContext({ agents: { list: () => [] }, jobs })
  t.after(() => fixture.dispose())

  apply(fixture.ctx, { enabled: false, tickSeconds: 1 })

  assert.equal(fixture.services.webServer.routes.length, 3)
  assert.equal(fixture.listeners.size, 0)
  assert.equal(subscribed, false)
  assert.equal(fixture.effects.length, 3, 'only the three route cleanups are registered')
  const status = readStatus(dir)
  assert.equal(status.enabled, false)
  assert.equal(status.reason, 'disabled')

  fixture.dispose()
  assert.equal(fixture.services.webServer.routes.length, 0)
})

function ctxListeners(fixture, event) {
  return fixture.listeners.get(event) || []
}
