/**
 * Idle power saver — host half.
 *
 * Watches this DSH host's live agent registry (one entry per running session),
 * the sessions parked on a human (approval request or user question), and the
 * background-job registry. When the "sleep after work" one-shot arm is set from
 * the sleep row in the sidebar's More menu — or, in automatic mode, once a
 * session has run — and
 * nothing productive has been running for `graceSeconds`, it performs one power
 * action on this machine.
 *
 * The bundle is a locally linked directory outside the profile, so it can only
 * import node: builtins: it declares no Config schema and no dependencies, and
 * the button reaches the Host over two authenticated web routes.
 */

import { execFile } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Power actions and the Windows command that performs each one. */
const COMMANDS = {
  hibernate: { file: 'shutdown.exe', args: ['/h'] },
  // With hibernation enabled Windows converts this sleep request to hibernate.
  sleep: { file: 'rundll32.exe', args: ['powrprof.dll,SetSuspendState', '0,1,0'] },
  shutdown: { file: 'shutdown.exe', args: ['/s', '/t', '0'] },
  lock: { file: 'rundll32.exe', args: ['user32.dll,LockWorkStation'] },
}

const DEFAULTS = {
  enabled: true,
  action: 'hibernate',
  graceSeconds: 300,
  dryRun: false,
/** Owner-only: hibernate only after the More-menu sleep row armed one cycle. */
  requireArm: true,
  /** A session parked on an approval or a question is not "running" work. */
  ignoreHumanWaits: true,
  considerJobs: true,
  requireActivity: true,
  requireUserAway: true,
  awaySeconds: 120,
  tickSeconds: 5,
}

const STATUS_PATH = '/dsh-power-idle/status'
const ARM_PATH = '/dsh-power-idle/arm'

/** Reported by PowerShell as milliseconds since the last keyboard or mouse input. */
const LAST_INPUT_PROBE = [
  "Add-Type @'",
  'using System;',
  'using System.Runtime.InteropServices;',
  'public static class DshPowerIdleProbe',
  '{',
  '  [StructLayout(LayoutKind.Sequential)]',
  '  private struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }',
  '  [DllImport("user32.dll")]',
  '  private static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);',
  '  public static long IdleMilliseconds()',
  '  {',
  '    LASTINPUTINFO info = new LASTINPUTINFO();',
  '    info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));',
  '    if (!GetLastInputInfo(ref info)) return -1;',
  '    return (long)((uint)Environment.TickCount - info.dwTime);',
  '  }',
  '}',
  "'@",
  '[DshPowerIdleProbe]::IdleMilliseconds()',
]

export const inject = ['agents']

export function apply(ctx, config) {
  const cfg = normalize(config)
  const action = String(cfg.action === undefined || cfg.action === null ? 'hibernate' : cfg.action)
    .trim()
    .toLowerCase()
  const graceMs = seconds(cfg.graceSeconds, DEFAULTS.graceSeconds) * 1000
  const awayMs = seconds(cfg.awaySeconds, DEFAULTS.awaySeconds) * 1000
  const tickMs = Math.max(1, seconds(cfg.tickSeconds, DEFAULTS.tickSeconds)) * 1000
  const power = COMMANDS[action]

  const runtime = {
    running: new Map(),
    waiting: new Map(),
    jobs: new Map(),
    everRan: false,
    armed: false,
    armedByButton: false,
    idleSince: null,
    dryRunLogged: false,
    lastAction: null,
    lastBlockers: '',
    evaluating: false,
    disposed: false,
  }

  const dataDir = resolveDataDir()
  try {
    mkdirSync(dataDir, { recursive: true })
  } catch {
    // A read-only profile keeps the plugin working without on-disk diagnostics.
  }

  function log(level, message, detail) {
    const record = { time: new Date().toISOString(), level, message }
    if (detail && typeof detail === 'object') record.detail = detail
    try {
      appendFileSync(join(dataDir, 'events.ndjson'), JSON.stringify(record) + '\n')
    } catch {
      // Diagnostics are best-effort; never let them break the power path.
    }
  }

  function isWaiting(id) {
    const entry = runtime.waiting.get(id)
    return Boolean(entry && (entry.approval > 0 || entry.question > 0))
  }

  function waitingIds() {
    const ids = []
    for (const id of runtime.waiting.keys()) if (isWaiting(id)) ids.push(id)
    return ids
  }

  /** Sessions doing work: running agents whose turn is not parked on a human. */
  function busySessionIds() {
    const ids = []
    for (const id of runtime.running.keys()) {
      if (cfg.ignoreHumanWaits && isWaiting(id)) continue
      ids.push(id)
    }
    return ids
  }

  function busyJobIds() {
    if (!cfg.considerJobs) return []
    const ids = []
    for (const [id, status] of runtime.jobs) {
      if (status === 'running' || status === 'stopping') ids.push(id)
    }
    return ids
  }

  function snapshot(reason) {
    const now = Date.now()
    const busy = busySessionIds()
    return {
      updatedAt: new Date(now).toISOString(),
      reason,
      platform: process.platform,
      enabled: cfg.enabled,
      action,
      dryRun: cfg.dryRun,
      requireArm: cfg.requireArm,
      armed: runtime.armed,
      armedByButton: runtime.armedByButton,
      everRan: runtime.everRan,
      runningSessions: busy,
      waitingSessions: cfg.ignoreHumanWaits ? waitingIds() : [],
      busyJobs: busyJobIds(),
      idleSeconds: runtime.idleSince === null ? null : Math.round((now - runtime.idleSince) / 1000),
      graceSeconds: Math.round(graceMs / 1000),
      actsInSeconds:
        runtime.idleSince === null ? null : Math.max(0, Math.round((graceMs - (now - runtime.idleSince)) / 1000)),
      lastAction: runtime.lastAction,
    }
  }

  function publish(reason) {
    try {
      writeFileSync(join(dataDir, 'status.json'), JSON.stringify(snapshot(reason), null, 2) + '\n')
    } catch {
      // See log().
    }
  }

  function noteRunning(id) {
    const wasRunning = runtime.running.has(id)
    runtime.running.set(id, 'running')
    runtime.everRan = true
    if (!cfg.requireArm) runtime.armed = true
    if (wasRunning) return
    runtime.idleSince = null
    runtime.dryRunLogged = false
  }

  /** Reconcile the tracked set with the live registry; cheap enough for every tick. */
  function sweep() {
    const agents = ctx.get('agents')
    const list = agents && typeof agents.list === 'function' ? agents.list() : []
    const live = new Set()
    for (const agent of list) {
      const id = String(agent.id)
      live.add(id)
      let status
      try {
        status = agent.status
      } catch {
        status = undefined
      }
      if (status === 'running') noteRunning(id)
      else if (status === 'idle') runtime.running.delete(id)
      // An implementation without a readable status keeps its recorded state.
    }
    for (const id of [...runtime.running.keys()]) {
      if (!live.has(id)) runtime.running.delete(id)
    }
    for (const id of [...runtime.waiting.keys()]) {
      if (!live.has(id)) runtime.waiting.delete(id)
    }
  }

  function markWaiting(id, kind) {
    const entry = runtime.waiting.get(id) || { approval: 0, question: 0 }
    entry[kind] += 1
    runtime.waiting.set(id, entry)
    runtime.idleSince = null
    log('info', 'session parked on a human; not counted as running', { sessionId: id, kind })
    publish('waiting for a human: ' + kind)
  }

  function clearWaiting(id, kind) {
    const entry = runtime.waiting.get(id)
    if (!entry) return
    entry[kind] = Math.max(0, entry[kind] - 1)
    if (entry.approval === 0 && entry.question === 0) runtime.waiting.delete(id)
    publish('human wait resolved: ' + kind)
  }

  function setArmed(next, source) {
    const armed = Boolean(next)
    const changed = runtime.armed !== armed
    runtime.armed = armed
    runtime.armedByButton = armed && cfg.requireArm
    runtime.idleSince = null
    runtime.dryRunLogged = false
    runtime.lastBlockers = ''
    if (changed) log('info', armed ? 'armed for one cycle by ' + source : 'disarmed by ' + source)
    publish(armed ? 'armed' : 'disarmed')
  }

  function perform() {
    const idleSeconds = runtime.idleSince === null ? 0 : Math.round((Date.now() - runtime.idleSince) / 1000)

    if (cfg.dryRun) {
      if (runtime.dryRunLogged) return
      runtime.dryRunLogged = true
      runtime.lastAction = { at: new Date().toISOString(), action, dryRun: true, idleSeconds }
      log('info', 'dry run: would perform ' + action, { idleSeconds })
      publish('dry run: would perform ' + action)
      return
    }

    // One cycle per arm: the button falls back to off after this attempt.
    runtime.armed = false
    runtime.armedByButton = false
    runtime.lastAction = { at: new Date().toISOString(), action, dryRun: false, idleSeconds, running: false }
    // Written and flushed synchronously before the machine can go down.
    log('warn', 'performing ' + action, { idleSeconds, graceSeconds: Math.round(graceMs / 1000) })
    publish('acting: ' + action)
    execFile(power.file, power.args, { windowsHide: true, timeout: 20000 }, (error, stdout, stderr) => {
      // shutdown.exe and rundll32 are frozen by the very suspend they request,
      // so a non-zero exit after a real hibernation is expected, not a failure.
      if (error) {
        const note = String(error.message || error).trim()
        runtime.lastAction.exitNote = note
        log(action === 'lock' ? 'error' : 'info', 'power action process ended: ' + note, {
          action,
          stderr: String(stderr || '').slice(0, 400),
        })
      } else {
        log('info', 'power action issued', { action })
      }
      publish('action finished')
    })
  }

  async function tick() {
    if (runtime.disposed || runtime.evaluating) return
    runtime.evaluating = true
    try {
      sweep()
      const sessions = busySessionIds()
      const jobs = busyJobIds()
      if (sessions.length > 0 || jobs.length > 0) {
        runtime.idleSince = null
        runtime.lastBlockers = ''
        publish('busy')
        return
      }

      if (runtime.idleSince === null) {
        runtime.idleSince = Date.now()
        log('info', 'no session or job is working; grace period started', {
          graceSeconds: Math.round(graceMs / 1000),
          waiting: cfg.ignoreHumanWaits ? waitingIds().length : 0,
        })
        publish('grace period started')
        return
      }

      if (Date.now() - runtime.idleSince < graceMs) {
        publish('waiting out the grace period')
        return
      }

      const blockers = []
      if (power === undefined) blockers.push('action "' + action + '" is not a power action')
      // The one-shot button is explicit intent, so it does not need a turn to
      // have run first; automatic mode still refuses to act on a fresh boot.
      if (!cfg.requireArm && cfg.requireActivity && !runtime.everRan) {
        blockers.push('no session has run since this host started')
      }
      if (!runtime.armed) {
        blockers.push(cfg.requireArm ? 'waiting for the one-shot arm button' : 'disarmed until a session runs again')
      }
      if (action === 'hibernate' && !(await hibernationEnabled())) {
        blockers.push('hibernation is turned off in Windows power settings')
      }
      if (blockers.length > 0) {
        // Restart the countdown instead of re-logging the same reason every tick.
        runtime.idleSince = Date.now()
        const reason = blockers.join('; ')
        if (reason !== runtime.lastBlockers) {
          runtime.lastBlockers = reason
          log('info', 'idle, but no power action will be performed', { blockers })
        }
        publish('blocked: ' + reason)
        return
      }

      if (cfg.requireUserAway) {
        const away = await userAwayMs()
        if (away !== null && away >= 0 && away < awayMs) {
          runtime.idleSince = Date.now()
          log('info', 'idle, but the user is still active at the keyboard', {
            awaySeconds: Math.round(away / 1000),
            requiredAwaySeconds: Math.round(awayMs / 1000),
          })
          publish('deferred: user is active')
          return
        }
      }

      perform()
    } catch (error) {
      log('error', 'evaluation failed: ' + messageOf(error))
    } finally {
      runtime.evaluating = false
    }
  }

  let hibernationCache = null
  async function hibernationEnabled() {
    if (hibernationCache === true) return true
    const enabled = await new Promise((resolve) => {
      execFile(
        'reg.exe',
        ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power'],
        { windowsHide: true, timeout: 10000 },
        (error, stdout) => {
          if (error || typeof stdout !== 'string') return resolve(null)
          const match = /HibernateEnabled(?:Default)?\s+REG_DWORD\s+0x([0-9a-fA-F]+)/.exec(stdout)
          resolve(match ? Number.parseInt(match[1], 16) !== 0 : null)
        },
      )
    })
    if (enabled === false) {
      log('warn', 'hibernation is disabled in the registry')
      return false
    }
    // `null` means "could not tell": let shutdown.exe decide and record the outcome.
    hibernationCache = true
    return true
  }

  async function userAwayMs() {
    if (process.platform !== 'win32') return null
    return await new Promise((resolve) => {
      execFile(
        powershellPath(),
        ['-NoProfile', '-NonInteractive', '-Command', LAST_INPUT_PROBE.join('\n')],
        { windowsHide: true, timeout: 20000, maxBuffer: 64 * 1024 },
        (error, stdout) => {
          if (error) {
            log('warn', 'last-input probe failed: ' + messageOf(error))
            return resolve(null)
          }
          const value = Number.parseInt(String(stdout || '').trim(), 10)
          resolve(Number.isFinite(value) ? value : null)
        },
      )
    })
  }

  // ---- Authenticated routes behind the More-menu sleep row -----------------

  function ownerOnly(peer) {
    return Boolean(peer && peer.principal && peer.principal.kind === 'owner')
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

  function readJsonBody(req) {
    return new Promise((resolve) => {
      const chunks = []
      let size = 0
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > 4096) {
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
    if (req.method !== 'GET' && req.method !== 'HEAD') return respondJson(res, 405, { error: 'method-not-allowed' })
    return respondJson(res, 200, snapshot('status endpoint'))
  }

  async function armRoute(req, res, peer) {
    if (!ownerOnly(peer)) return respondJson(res, 403, { error: 'owner-only' })
    if (req.method !== 'POST') return respondJson(res, 405, { error: 'method-not-allowed' })
    if (!cfg.enabled) return respondJson(res, 409, { error: 'disabled' })
    const type = String((req.headers && req.headers['content-type']) || '')
    if (!type.includes('application/json')) return respondJson(res, 415, { error: 'json-required' })
    // A custom header keeps a cross-site form post from reaching this route.
    if (String((req.headers && req.headers['x-dsh-power-idle']) || '') !== '1') {
      return respondJson(res, 403, { error: 'header-required' })
    }
    const body = await readJsonBody(req)
    if (!body || typeof body.armed !== 'boolean') return respondJson(res, 400, { error: 'armed-boolean-required' })
    setArmed(body.armed, 'the More-menu sleep row')
    return respondJson(res, 200, snapshot('armed by the More-menu sleep row'))
  }

  function registerRoutes() {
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
  }

  // ---- Web routes: kept up even while disabled so the button can say so ----

  registerRoutes()

  if (!cfg.enabled) {
    log('info', 'plugin is disabled by config; no listener or countdown runs')
    publish('disabled')
    return
  }

  // ---- Effects: every registration is removed when the plugin unloads -----

  ctx.on('agent/status', (payload) => {
    const id = payload && payload.agent ? String(payload.agent.id) : ''
    if (!id) return
    if (payload.status === 'running') noteRunning(id)
    else runtime.running.delete(id)
    publish('agent/status ' + String(payload.status))
  })

  ctx.on('agent/disposed', (payload) => {
    const id = payload && payload.agent ? String(payload.agent.id) : ''
    if (id) {
      runtime.running.delete(id)
      runtime.waiting.delete(id)
    }
    publish('agent/disposed')
  })

  // A session waiting for the user is not doing work: track the parked window.
  ctx.on('approval/request', async (req, next) => {
    const id = req && req.agent ? String(req.agent.id) : ''
    if (!id) return next()
    markWaiting(id, 'approval')
    try {
      return await next()
    } finally {
      clearWaiting(id, 'approval')
    }
  })

  ctx.on('user-questions/request', async (request, next) => {
    const id = request && request.agent ? String(request.agent.id) : ''
    if (!id) return next()
    markWaiting(id, 'question')
    try {
      return await next()
    } finally {
      clearWaiting(id, 'question')
    }
  })

  ctx.effect(() => {
    const jobs = ctx.get('jobs')
    if (!jobs || !jobs.events || typeof jobs.events.subscribe !== 'function') return undefined
    try {
      return jobs.events.subscribe({ owners: 'all' }, (event) => {
        const job = event && event.job
        if (!job || !job.id) return
        const id = String(job.id)
        if (event.type === 'settled' || event.type === 'removed') runtime.jobs.delete(id)
        else if (job.status === 'running' || job.status === 'stopping') runtime.jobs.set(id, job.status)
        else runtime.jobs.delete(id)
        publish('job/' + String(event.type))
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
      void tick()
    }, tickMs)
    if (handle && typeof handle.unref === 'function') handle.unref()
    return () => clearInterval(handle)
  })

  ctx.effect(() => () => {
    runtime.disposed = true
  })

  if (process.platform !== 'win32') {
    log('warn', 'this plugin performs Windows power actions only; nothing will be performed on ' + process.platform)
  }
  log('info', 'plugin activated', {
    action,
    graceSeconds: Math.round(graceMs / 1000),
    dryRun: cfg.dryRun,
    requireArm: cfg.requireArm,
    ignoreHumanWaits: cfg.ignoreHumanWaits,
    considerJobs: cfg.considerJobs,
    requireUserAway: cfg.requireUserAway,
    tickSeconds: Math.round(tickMs / 1000),
  })
  publish('activated')
}

function normalize(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const result = {}
  for (const key of Object.keys(DEFAULTS)) {
    const fallback = DEFAULTS[key]
    const value = Object.prototype.hasOwnProperty.call(source, key) ? source[key] : fallback
    result[key] = typeof fallback === 'boolean' ? bool(value, fallback) : value
  }
  return result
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
  return Math.min(parsed, 7 * 24 * 60 * 60)
}

function messageOf(error) {
  if (error && typeof error === 'object' && 'message' in error) return String(error.message)
  return String(error)
}

function resolveDataDir() {
  const profileDir = process.env.DSH_PROFILE_DIR
  const base = profileDir ? join(profileDir, 'plugin-data') : join(homedir(), '.dsh', 'plugin-data')
  return join(base, 'dsh-power-idle')
}

function powershellPath() {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}
