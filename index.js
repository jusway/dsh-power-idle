/**
 * Idle power saver — Cordis entry (host half).
 *
 * Wire the Cordis event/service layer into the decision core, register the two
 * owner-authenticated routes, and own the disposable timer. All decisions live
 * in lib/controller.js; all Windows details live in lib/power.js.
 *
 * This is a locally linked bundle and imports only node: builtins and its own
 * relative modules. It exports no Config schema; the More-menu row reaches the
 * Host over the two authenticated web routes registered by lib/routes.js.
 */

import { createController } from './lib/controller.js'
import { createDiagnostics, resolveDataDir } from './lib/diagnostics.js'
import { createPowerTools } from './lib/power.js'
import { createRouteHandlers, registerRoutes } from './lib/routes.js'

export const inject = ['agents']

export function apply(ctx, config) {
  const diagnostics = createDiagnostics(resolveDataDir())
  const controller = createController({
    config,
    diagnostics,
    power: createPowerTools(),
    getAgents: () => ctx.get('agents'),
    getJobs: () => ctx.get('jobs'),
  })
  const log = (level, message, detail) => controller.log(level, message, detail)

  // Routes stay up even while the config switch is off, so the row can say so.
  registerRoutes(ctx, createRouteHandlers({ controller }), log)

  if (!controller.activate()) return

  // ---- Effects: every registration is removed when the plugin unloads -----

  ctx.on('agent/status', (payload) => {
    controller.handleAgentStatus(payload)
  })

  ctx.on('agent/disposed', (payload) => {
    controller.handleAgentDisposed(payload)
  })

  // A session waiting for the user is not doing work: track the parked window.
  ctx.on('approval/request', async (req, next) => {
    const id = req && req.agent ? String(req.agent.id) : ''
    if (!id) return next()
    controller.markWaiting(id, 'approval')
    try {
      return await next()
    } finally {
      controller.clearWaiting(id, 'approval')
    }
  })

  ctx.on('user-questions/request', async (request, next) => {
    const id = request && request.agent ? String(request.agent.id) : ''
    if (!id) return next()
    controller.markWaiting(id, 'question')
    try {
      return await next()
    } finally {
      controller.clearWaiting(id, 'question')
    }
  })

  ctx.effect(() => {
    const jobs = ctx.get('jobs')
    if (!jobs || !jobs.events || typeof jobs.events.subscribe !== 'function') return undefined
    try {
      return jobs.events.subscribe({ owners: 'all' }, (event) => {
        controller.handleJobEvent(event)
      })
    } catch (error) {
      log('warn', 'cannot watch background jobs: ' + messageOf(error))
      return undefined
    }
  })

  ctx.effect(() => {
    // A plain Node timer: reading `ctx.interval` would require injecting the
    // timer service, and this plugin only needs one disposable interval.
    const handle = setInterval(() => {
      void controller.tick()
    }, controller.tickMs)
    if (handle && typeof handle.unref === 'function') handle.unref()
    return () => clearInterval(handle)
  })

  ctx.effect(() => () => {
    controller.dispose()
  })
}

function messageOf(error) {
  if (error && typeof error === 'object' && 'message' in error) return String(error.message)
  return String(error)
}
