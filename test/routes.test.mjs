import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createRouteHandlers } from '../lib/routes.js'
import { controllerHarness, fakeResponse } from './helpers.mjs'

const OWNER = { principal: { kind: 'owner' } }
const GUEST = { principal: { kind: 'guest' } }

function postRequest(body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const req = Readable.from([Buffer.from(text)])
  req.method = 'POST'
  req.headers = {
    'content-type': 'application/json; charset=utf-8',
    'x-dsh-power-idle': '1',
    ...headers,
  }
  return req
}

test('status is owner-only and returns the controller snapshot', (t) => {
  const h = controllerHarness(t, { config: { action: 'none' }, agents: [] })
  const handlers = createRouteHandlers({ controller: h.controller })

  const res = fakeResponse()
  handlers.statusRoute({ method: 'GET', headers: {} }, res, OWNER)
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['cache-control'], 'no-store')
  const body = res.json()
  assert.equal(body.enabled, true)
  assert.equal(body.armed, false)
  assert.equal(body.action, 'none')

  const denied = fakeResponse()
  handlers.statusRoute({ method: 'GET', headers: {} }, denied, GUEST)
  assert.equal(denied.statusCode, 403)
  assert.deepEqual(denied.json(), { error: 'owner-only' })

  const wrongMethod = fakeResponse()
  handlers.statusRoute({ method: 'POST', headers: {} }, wrongMethod, OWNER)
  assert.equal(wrongMethod.statusCode, 405)

  const head = fakeResponse()
  handlers.statusRoute({ method: 'HEAD', headers: {} }, head, OWNER)
  assert.equal(head.statusCode, 200)
})

test('a valid arm POST toggles the one-shot arm and returns the fresh state', async (t) => {
  const h = controllerHarness(t, { config: { action: 'none' }, agents: [] })
  const handlers = createRouteHandlers({ controller: h.controller })

  const armedResponse = fakeResponse()
  await handlers.armRoute(postRequest({ armed: true }), armedResponse, OWNER)
  assert.equal(armedResponse.statusCode, 200)
  assert.equal(armedResponse.json().armed, true)
  assert.equal(armedResponse.json().armedByButton, true)

  const disarmedResponse = fakeResponse()
  await handlers.armRoute(postRequest({ armed: false }), disarmedResponse, OWNER)
  assert.equal(disarmedResponse.statusCode, 200)
  assert.equal(disarmedResponse.json().armed, false)
  assert.equal(h.controller.snapshot('check').armed, false)
})

test('arm POST refuses callers, methods, headers, and bodies it cannot trust', async (t) => {
  const h = controllerHarness(t, { config: { action: 'none' }, agents: [] })
  const handlers = createRouteHandlers({ controller: h.controller })
  const cases = []

  const guestRes = fakeResponse()
  await handlers.armRoute(postRequest({ armed: true }), guestRes, GUEST)
  cases.push(['guest peer', guestRes, 403, 'owner-only'])

  const methodRes = fakeResponse()
  const getReq = Readable.from([''])
  getReq.method = 'GET'
  getReq.headers = {}
  await handlers.armRoute(getReq, methodRes, OWNER)
  cases.push(['wrong method', methodRes, 405, 'method-not-allowed'])

  const typeRes = fakeResponse()
  await handlers.armRoute(postRequest({ armed: true }, { 'content-type': 'text/plain' }), typeRes, OWNER)
  cases.push(['wrong content type', typeRes, 415, 'json-required'])

  const headerRes = fakeResponse()
  await handlers.armRoute(postRequest({ armed: true }, { 'x-dsh-power-idle': '0' }), headerRes, OWNER)
  cases.push(['missing custom header', headerRes, 403, 'header-required'])

  for (const [label, body] of [['non-boolean', { armed: 'yes' }], ['empty object', {}], ['invalid json', '{nope']]) {
    const res = fakeResponse()
    await handlers.armRoute(postRequest(body), res, OWNER)
    cases.push([label, res, 400, 'armed-boolean-required'])
  }

  for (const [label, res, status, error] of cases) {
    assert.equal(res.statusCode, status, label)
    assert.deepEqual(res.json(), { error }, label)
  }
  assert.equal(h.controller.snapshot('check').armed, false)
})

test('a disabled plug-in keeps status up but refuses to arm with 409', async (t) => {
  const h = controllerHarness(t, { config: { enabled: false }, agents: [] })
  const handlers = createRouteHandlers({ controller: h.controller })

  const statusRes = fakeResponse()
  handlers.statusRoute({ method: 'GET', headers: {} }, statusRes, OWNER)
  assert.equal(statusRes.statusCode, 200)
  assert.equal(statusRes.json().enabled, false)

  const armRes = fakeResponse()
  await handlers.armRoute(postRequest({ armed: true }), armRes, OWNER)
  assert.equal(armRes.statusCode, 409)
  assert.deepEqual(armRes.json(), { error: 'disabled' })
})

test('an oversized arm body is rejected as an invalid body', async (t) => {
  const h = controllerHarness(t, { config: { action: 'none' }, agents: [] })
  const handlers = createRouteHandlers({ controller: h.controller })
  const res = fakeResponse()
  await handlers.armRoute(postRequest(JSON.stringify({ armed: true, padding: 'x'.repeat(5000) })), res, OWNER)
  assert.equal(res.statusCode, 400)
  assert.equal(h.controller.snapshot('check').armed, false)
})

test('timer POST starts, resets, and cancels a countdown and returns the fresh state', async (t) => {
  const h = controllerHarness(t, { config: { action: 'none' }, agents: [] })
  const handlers = createRouteHandlers({ controller: h.controller })

  const armed = fakeResponse()
  await handlers.armRoute(postRequest({ armed: true }), armed, OWNER)
  assert.equal(armed.json().armed, true)

  const started = fakeResponse()
  await handlers.timerRoute(postRequest({ seconds: 1800 }), started, OWNER)
  assert.equal(started.statusCode, 200)
  assert.equal(started.json().armed, false, 'a countdown supersedes the idle arm')
  assert.equal(started.json().timer.durationSeconds, 1800)
  assert.equal(started.json().timer.remainingSeconds, 1800)
  assert.equal(started.json().timer.due, false)

  const reset = fakeResponse()
  await handlers.timerRoute(postRequest({ seconds: 60 }), reset, OWNER)
  assert.equal(reset.statusCode, 200)
  assert.equal(reset.json().timer.durationSeconds, 60)

  const cancelled = fakeResponse()
  await handlers.timerRoute(postRequest({ seconds: null }), cancelled, OWNER)
  assert.equal(cancelled.statusCode, 200)
  assert.equal(cancelled.json().timer, null)
  assert.equal(h.controller.snapshot('check').timer, null)
})

test('timer POST refuses callers, methods, headers, and bodies it cannot trust', async (t) => {
  const h = controllerHarness(t, { config: { action: 'none' }, agents: [] })
  const handlers = createRouteHandlers({ controller: h.controller })
  const cases = []

  const guestRes = fakeResponse()
  await handlers.timerRoute(postRequest({ seconds: 60 }), guestRes, GUEST)
  cases.push(['guest peer', guestRes, 403, 'owner-only'])

  const getRes = fakeResponse()
  const getReq = Readable.from([''])
  getReq.method = 'GET'
  getReq.headers = {}
  await handlers.timerRoute(getReq, getRes, OWNER)
  cases.push(['wrong method', getRes, 405, 'method-not-allowed'])

  const typeRes = fakeResponse()
  await handlers.timerRoute(postRequest({ seconds: 60 }, { 'content-type': 'text/plain' }), typeRes, OWNER)
  cases.push(['wrong content type', typeRes, 415, 'json-required'])

  const headerRes = fakeResponse()
  await handlers.timerRoute(postRequest({ seconds: 60 }, { 'x-dsh-power-idle': '0' }), headerRes, OWNER)
  cases.push(['missing custom header', headerRes, 403, 'header-required'])

  for (const [label, body, error] of [
    ['empty object', {}, 'seconds-integer-or-null-required'],
    ['invalid json', '{nope', 'seconds-integer-or-null-required'],
    ['zero', { seconds: 0 }, 'seconds-out-of-range'],
    ['negative', { seconds: -1 }, 'seconds-out-of-range'],
    ['fractional', { seconds: 1.5 }, 'seconds-out-of-range'],
    ['string', { seconds: '60' }, 'seconds-out-of-range'],
    ['boolean', { seconds: true }, 'seconds-out-of-range'],
    ['over seven days', { seconds: 604801 }, 'seconds-out-of-range'],
  ]) {
    const res = fakeResponse()
    await handlers.timerRoute(postRequest(body), res, OWNER)
    cases.push([label, res, 400, error])
  }

  for (const [label, res, status, error] of cases) {
    assert.equal(res.statusCode, status, label)
    assert.deepEqual(res.json(), { error }, label)
  }
  assert.equal(h.controller.snapshot('check').timer, null)
})

test('a disabled plug-in refuses a timer with 409', async (t) => {
  const h = controllerHarness(t, { config: { enabled: false }, agents: [] })
  const handlers = createRouteHandlers({ controller: h.controller })
  const res = fakeResponse()
  await handlers.timerRoute(postRequest({ seconds: 60 }), res, OWNER)
  assert.equal(res.statusCode, 409)
  assert.deepEqual(res.json(), { error: 'disabled' })
})

test('an oversized timer body is rejected as an invalid body', async (t) => {
  const h = controllerHarness(t, { config: { action: 'none' }, agents: [] })
  const handlers = createRouteHandlers({ controller: h.controller })
  const res = fakeResponse()
  await handlers.timerRoute(postRequest(JSON.stringify({ seconds: 60, padding: 'x'.repeat(5000) })), res, OWNER)
  assert.equal(res.statusCode, 400)
  assert.equal(res.json().error, 'seconds-integer-or-null-required')
  assert.equal(h.controller.snapshot('check').timer, null)
})
