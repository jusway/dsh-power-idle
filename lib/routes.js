/**
 * The authenticated web routes behind the More-menu rows.
 *
 * GET  /dsh-power-idle/status  -> the controller snapshot
 * POST /dsh-power-idle/arm     -> { armed: true | false }
 * POST /dsh-power-idle/timer   -> { seconds: integer 1..604800 | null }
 *
 * The server applies `auth: 'required'` before dispatching, and the handlers
 * additionally require an owner peer. The POST also needs JSON plus the custom
 * header, so a cross-site page cannot arm a sleep or start a countdown.
 */

import { isValidCountdown } from './countdown.js'

export const STATUS_PATH = '/dsh-power-idle/status'
export const ARM_PATH = '/dsh-power-idle/arm'
export const TIMER_PATH = '/dsh-power-idle/timer'
const MAX_BODY_BYTES = 4096

export function createRouteHandlers({ controller }) {
  function ownerOnly(peer) {
    return Boolean(peer && peer.principal && peer.principal.kind === 'owner')
  }

  function readJsonBody(req) {
    return new Promise((resolve) => {
      const chunks = []
      let size = 0
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          resolve(undefined)
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf8')
          resolve(text ? JSON.parse(text) : {})
        } catch {
          resolve(undefined)
        }
      })
      req.on('error', () => resolve(undefined))
    })
  }

  function statusRoute(req, res, peer) {
    if (!ownerOnly(peer)) return respondJson(res, 403, { error: 'owner-only' })
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return respondJson(res, 405, { error: 'method-not-allowed' })
    }
    return respondJson(res, 200, controller.snapshot('status endpoint'))
  }

  async function armRoute(req, res, peer) {
    if (!ownerOnly(peer)) return respondJson(res, 403, { error: 'owner-only' })
    if (req.method !== 'POST') return respondJson(res, 405, { error: 'method-not-allowed' })
    if (!controller.isEnabled()) return respondJson(res, 409, { error: 'disabled' })
    const type = String((req.headers && req.headers['content-type']) || '')
    if (!type.includes('application/json')) return respondJson(res, 415, { error: 'json-required' })
    // A custom header keeps a cross-site form post from reaching this route.
    if (String((req.headers && req.headers['x-dsh-power-idle']) || '') !== '1') {
      return respondJson(res, 403, { error: 'header-required' })
    }
    const body = await readJsonBody(req)
    if (!body || typeof body.armed !== 'boolean') return respondJson(res, 400, { error: 'armed-boolean-required' })
    controller.setArmed(body.armed, 'the More-menu sleep row')
    return respondJson(res, 200, controller.snapshot('armed by the More-menu sleep row'))
  }

  async function timerRoute(req, res, peer) {
    if (!ownerOnly(peer)) return respondJson(res, 403, { error: 'owner-only' })
    if (req.method !== 'POST') return respondJson(res, 405, { error: 'method-not-allowed' })
    if (!controller.isEnabled()) return respondJson(res, 409, { error: 'disabled' })
    const type = String((req.headers && req.headers['content-type']) || '')
    if (!type.includes('application/json')) return respondJson(res, 415, { error: 'json-required' })
    if (String((req.headers && req.headers['x-dsh-power-idle']) || '') !== '1') {
      return respondJson(res, 403, { error: 'header-required' })
    }
    const body = await readJsonBody(req)
    if (!body || typeof body !== 'object' || !Object.prototype.hasOwnProperty.call(body, 'seconds')) {
      return respondJson(res, 400, { error: 'seconds-integer-or-null-required' })
    }
    if (body.seconds !== null && !isValidCountdown(body.seconds)) {
      return respondJson(res, 400, { error: 'seconds-out-of-range' })
    }
    if (!controller.setTimer(body.seconds, 'the More-menu timer row')) {
      return respondJson(res, 400, { error: 'seconds-out-of-range' })
    }
    return respondJson(res, 200, controller.snapshot('countdown changed from the More-menu timer row'))
  }

  return { statusRoute, armRoute, timerRoute }
}

/**
 * Register the exact routes on the Host web server. Modern Cordis contexts
 * use `ctx.inject` so route teardown is tied to this plugin's effect scope;
 * the fallback keeps the plugin usable with a plain service-getter context.
 */
export function registerRoutes(ctx, { statusRoute, armRoute, timerRoute }, log = () => {}) {
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (scope) => {
      const server = scope.webServer
      scope.effect(
        () =>
          server.register({
            kind: 'exact',
            path: STATUS_PATH,
            auth: 'required',
            handler: (req, res, peer) => {
              try {
                statusRoute(req, res, peer)
              } catch (error) {
                log('warn', 'status route failed: ' + messageOf(error))
              }
            },
          }),
        'dsh-power-idle: status route',
      )
      scope.effect(
        () =>
          server.register({
            kind: 'exact',
            path: ARM_PATH,
            auth: 'required',
            handler: (req, res, peer) => {
              void armRoute(req, res, peer).catch((error) => {
                log('warn', 'arm route failed: ' + messageOf(error))
                try {
                  respondJson(res, 500, { error: 'arm-failed' })
                } catch {
                  // The response may already be gone.
                }
              })
            },
          }),
        'dsh-power-idle: arm route',
      )
      scope.effect(
        () =>
          server.register({
            kind: 'exact',
            path: TIMER_PATH,
            auth: 'required',
            handler: (req, res, peer) => {
              void timerRoute(req, res, peer).catch((error) => {
                log('warn', 'timer route failed: ' + messageOf(error))
                try {
                  respondJson(res, 500, { error: 'timer-failed' })
                } catch {
                  // The response may already be gone.
                }
              })
            },
          }),
        'dsh-power-idle: timer route',
      )
    })
    return
  }

  const server = ctx.get('webServer')
  if (!server || typeof server.register !== 'function') {
    log('warn', 'the webServer service is unavailable; the More-menu row cannot reach this plugin')
    return
  }
  ctx.effect(() =>
    server.register({ kind: 'exact', path: STATUS_PATH, auth: 'required', handler: statusRoute }),
  )
  ctx.effect(() => server.register({ kind: 'exact', path: ARM_PATH, auth: 'required', handler: armRoute }))
  ctx.effect(() => server.register({ kind: 'exact', path: TIMER_PATH, auth: 'required', handler: timerRoute }))
}

function respondJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(payload)),
  })
  res.end(payload)
}

function messageOf(error) {
  if (error && typeof error === 'object' && 'message' in error) return String(error.message)
  return String(error)
}
