/**
 * The decision core of dsh-power-idle.
 *
 * Tracks what DSH is doing, decides whether this machine may be put to sleep,
 * and calls the injected power tools at the one allowed moment. It is kept
 * independent of Cordis so tests can drive time and power commands directly.
 *
 * Safety invariants:
 * - an action needs a consumed-state check: armed (or automatic mode), no busy
 *   session/job, at least `graceMs` of quiet, and (for hibernate) hibernation on;
 * - `tick()` is single-flight, and any await is followed by `stillReady()` so
 *   new work or a disarm that arrives during a slow probe cancels the action;
 * - the arm is consumed before the command starts, so waking never acts again.
 */

import { resolveOptions } from './config.js'
import { countdownSnapshot, isCountdownDue, isValidCountdown, startCountdown } from './countdown.js'

export function createController({
  config,
  diagnostics,
  power,
  getAgents = () => undefined,
  getJobs = () => undefined,
  now = Date.now,
}) {
  const options = resolveOptions(config)
  const { config: cfg, action, graceMs, awayMs, tickMs } = options

  const state = {
    running: new Set(),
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
    jobsWarned: false,
    timer: null,
  }

  function log(level, message, detail) {
    diagnostics.log(level, message, detail)
  }

  // ---- Who is doing work? --------------------------------------------------

  function isWaiting(id) {
    const entry = state.waiting.get(id)
    return Boolean(entry && (entry.approval > 0 || entry.question > 0))
  }

  function waitingIds() {
    const ids = []
    for (const id of state.waiting.keys()) if (isWaiting(id)) ids.push(id)
    return ids
  }

  /** Sessions doing work: running agents whose turn is not parked on a human. */
  function busySessionIds() {
    const ids = []
    for (const id of state.running) {
      if (cfg.ignoreHumanWaits && isWaiting(id)) continue
      ids.push(id)
    }
    return ids
  }

  function busyJobIds() {
    if (!cfg.considerJobs) return []
    const ids = []
    for (const [id, status] of state.jobs) {
      if (status === 'running' || status === 'stopping') ids.push(id)
    }
    return ids
  }

  function noteRunning(id) {
    const wasRunning = state.running.has(id)
    state.running.add(id)
    state.everRan = true
    if (!cfg.requireArm && state.timer === null) state.armed = true
    if (wasRunning) return
    state.idleSince = null
    state.dryRunLogged = false
  }

  function markWaiting(id, kind) {
    const entry = state.waiting.get(id) || { approval: 0, question: 0 }
    entry[kind] += 1
    state.waiting.set(id, entry)
    state.idleSince = null
    log('info', 'session parked on a human; not counted as running', { sessionId: id, kind })
    publish('waiting for a human: ' + kind)
  }

  function clearWaiting(id, kind) {
    const entry = state.waiting.get(id)
    if (!entry) return
    entry[kind] = Math.max(0, entry[kind] - 1)
    if (entry.approval === 0 && entry.question === 0) state.waiting.delete(id)
    publish('human wait resolved: ' + kind)
  }

  // ---- Cordis lifecycle events ---------------------------------------------

  function handleAgentStatus(payload) {
    const id = payload && payload.agent ? String(payload.agent.id) : ''
    if (!id) return
    if (payload.status === 'running') noteRunning(id)
    else state.running.delete(id)
    publish('agent/status ' + String(payload.status))
  }

  function handleAgentDisposed(payload) {
    const id = payload && payload.agent ? String(payload.agent.id) : ''
    if (id) {
      state.running.delete(id)
      state.waiting.delete(id)
    }
    publish('agent/disposed')
  }

  function handleJobEvent(event) {
    const job = event && event.job
    if (!job || !job.id) return
    const id = String(job.id)
    if (event.type === 'settled' || event.type === 'removed') state.jobs.delete(id)
    else if (job.status === 'running' || job.status === 'stopping') state.jobs.set(id, job.status)
    else state.jobs.delete(id)
    publish('job/' + String(event.type))
  }

  /**
   * Reconcile the tracked sets with the live services; cheap enough for every
   * tick. Job events only describe changes after subscription, so live jobs
   * must also be seeded with `jobs.list(caller)` for every live session.
   */
  function sweep() {
    const agents = liveAgents()
    const live = new Set()
    for (const agent of agents) {
      if (!agent || agent.id === undefined) continue
      const id = String(agent.id)
      live.add(id)
      let status
      try {
        status = agent.status
      } catch {
        status = undefined
      }
      if (status === 'running') noteRunning(id)
      else if (status === 'idle') state.running.delete(id)
      // An implementation without a readable status keeps its recorded state.
    }
    for (const id of [...state.running]) {
      if (!live.has(id)) state.running.delete(id)
    }
    for (const id of [...state.waiting.keys()]) {
      if (!live.has(id)) state.waiting.delete(id)
    }
    seedLiveJobs(agents)
  }

  function liveAgents() {
    const agents = getAgents()
    return agents && typeof agents.list === 'function' ? agents.list() : []
  }

  function seedLiveJobs(agents) {
    const jobs = getJobs()
    if (!jobs || typeof jobs.list !== 'function') return
    const live = new Map()
    let failed = null
    const collect = (views) => {
      if (!Array.isArray(views)) return
      for (const view of views) {
        if (!view || view.id === undefined) continue
        const status = view.status
        if (status === 'running' || status === 'stopping') live.set(String(view.id), status)
      }
    }
    try {
      collect(jobs.list())
    } catch (error) {
      failed = error
    }
    for (const agent of agents) {
      if (!agent || agent.id === undefined) continue
      try {
        collect(jobs.list(String(agent.id)))
      } catch (error) {
        failed = error
      }
    }
    if (failed) {
      if (!state.jobsWarned) {
        state.jobsWarned = true
        log('warn', 'cannot list live background jobs: ' + messageOf(failed))
      }
      return
    }
    state.jobs = live
  }

  // ---- Snapshot and arm state ----------------------------------------------

  function snapshot(reason) {
    const time = now()
    const busy = busySessionIds()
    return {
      updatedAt: new Date(time).toISOString(),
      reason,
      platform: power.platform || process.platform,
      enabled: cfg.enabled,
      action,
      dryRun: cfg.dryRun,
      requireArm: cfg.requireArm,
      armed: state.armed,
      armedByButton: state.armedByButton,
      timer: countdownSnapshot(state.timer, time),
      everRan: state.everRan,
      runningSessions: busy,
      waitingSessions: cfg.ignoreHumanWaits ? waitingIds() : [],
      busyJobs: busyJobIds(),
      idleSeconds: state.idleSince === null ? null : Math.round((time - state.idleSince) / 1000),
      graceSeconds: Math.round(graceMs / 1000),
      actsInSeconds:
        state.idleSince === null
          ? null
          : Math.max(0, Math.round((graceMs - (time - state.idleSince)) / 1000)),
      lastAction: state.lastAction,
    }
  }

  function publish(reason) {
    diagnostics.writeStatus(snapshot(reason))
  }

  function setArmed(next, source) {
    const armed = Boolean(next)
    const changed = state.armed !== armed
    if (armed && state.timer !== null) {
      state.timer = null
      log('info', 'countdown cancelled because the idle sleep was armed', { source })
    }
    state.armed = armed
    state.armedByButton = armed && cfg.requireArm
    state.idleSince = null
    state.dryRunLogged = false
    state.lastBlockers = ''
    if (changed) log('info', armed ? 'armed for one cycle by ' + source : 'disarmed by ' + source)
    publish(armed ? 'armed' : 'disarmed')
  }

  function setTimer(seconds, source = 'the More-menu timer row') {
    if (seconds === null) {
      const hadTimer = state.timer !== null
      state.timer = null
      state.idleSince = null
      state.dryRunLogged = false
      state.lastBlockers = ''
      if (hadTimer) log('info', 'countdown cancelled by ' + source)
      publish('countdown cancelled')
      return true
    }
    if (!isValidCountdown(seconds)) return false

    const previous = state.timer
    const wasArmed = state.armed
    // A countdown is a fresh explicit intent: it supersedes the idle arm.
    state.armed = false
    state.armedByButton = false
    state.timer = startCountdown(seconds, now())
    state.idleSince = null
    state.dryRunLogged = false
    state.lastBlockers = ''
    log('info', previous === null ? 'countdown started by ' + source : 'countdown reset by ' + source, {
      seconds,
      dueAt: new Date(state.timer.dueAt).toISOString(),
    })
    if (wasArmed) log('info', 'idle sleep arm replaced by the countdown', { source })
    publish('countdown started')
    return true
  }

  /** Which explicit one-shot intent, if any, currently allows an action? */
  function actionTrigger() {
    if (isCountdownDue(state.timer, now())) return 'timer'
    return state.armed ? 'armed' : null
  }

  // ---- The one-shot action -------------------------------------------------

  function perform(trigger) {
    const idleSeconds = state.idleSince === null ? 0 : Math.round((now() - state.idleSince) / 1000)

    if (cfg.dryRun) {
      if (state.dryRunLogged) return
      state.dryRunLogged = true
      state.lastAction = { at: new Date(now()).toISOString(), action, dryRun: true, idleSeconds, trigger }
      log('info', 'dry run: would perform ' + action, { idleSeconds, trigger })
      publish('dry run: would perform ' + action)
      return
    }

    // One cycle per arm or countdown: both intents end with this attempt.
    state.armed = false
    state.armedByButton = false
    state.timer = null
    state.lastAction = {
      at: new Date(now()).toISOString(),
      action,
      dryRun: false,
      idleSeconds,
      trigger,
      running: false,
    }
    // Written and flushed synchronously before the machine can go down.
    log('warn', 'performing ' + action, {
      idleSeconds,
      graceSeconds: Math.round(graceMs / 1000),
      trigger,
    })
    publish('acting: ' + action)
    power.run(action, ({ error, stderr }) => {
      // shutdown.exe and rundll32 are frozen by the very suspend they request,
      // so a non-zero exit after a real hibernation is expected, not a failure.
      if (error) {
        const note = String(error.message || error).trim()
        state.lastAction.exitNote = note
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

  /** Re-check after an async probe: new work or a disarm must win the race. */
  function stillReady() {
    if (state.disposed) return false
    sweep()
    if (busySessionIds().length > 0 || busyJobIds().length > 0) {
      state.idleSince = null
      state.lastBlockers = ''
      publish('busy')
      return false
    }
    if (!actionTrigger()) return false
    if (state.idleSince === null || now() - state.idleSince < graceMs) {
      publish('evaluation interrupted: activity changed')
      return false
    }
    return true
  }

  async function tick() {
    if (state.disposed || state.evaluating) return
    state.evaluating = true
    try {
      sweep()
      const sessions = busySessionIds()
      const jobs = busyJobIds()
      if (sessions.length > 0 || jobs.length > 0) {
        state.idleSince = null
        state.lastBlockers = ''
        publish('busy')
        return
      }

      // A pending countdown is not due yet. Keep idle tracking at zero so the
      // normal quiet grace starts only when the deadline actually arrives.
      if (state.timer !== null && !isCountdownDue(state.timer, now())) {
        state.idleSince = null
        const reason = 'waiting for the countdown to reach zero'
        if (state.lastBlockers !== reason) {
          state.lastBlockers = reason
          log('info', 'no session or job is working; countdown is still pending', {
            remainingSeconds: Math.ceil((state.timer.dueAt - now()) / 1000),
          })
        }
        publish('blocked: ' + reason)
        return
      }

      if (state.idleSince === null) {
        state.idleSince = now()
        log('info', 'no session or job is working; grace period started', {
          graceSeconds: Math.round(graceMs / 1000),
          waiting: cfg.ignoreHumanWaits ? waitingIds().length : 0,
        })
        publish('grace period started')
        return
      }

      if (now() - state.idleSince < graceMs) {
        publish('waiting out the grace period')
        return
      }

      const blockers = []
      if (!power.commandFor(action)) blockers.push('action "' + action + '" is not a power action')
      // The button and countdown are explicit intent, so they do not need a
      // turn first; automatic mode still refuses to act on a fresh boot.
      if (!cfg.requireArm && cfg.requireActivity && !state.everRan && state.timer === null) {
        blockers.push('no session has run since this host started')
      }
      if (actionTrigger() === null) {
        if (state.timer !== null) blockers.push('waiting for the countdown to reach zero')
        else blockers.push(cfg.requireArm ? 'waiting for the one-shot arm button' : 'disarmed until a session runs again')
      }

      if (blockers.length === 0 && action === 'hibernate') {
        const enabled = await power.hibernationEnabled()
        if (!stillReady()) return
        if (!enabled) blockers.push('hibernation is turned off in Windows power settings')
      }

      if (blockers.length > 0) {
        // Restart the countdown instead of re-logging the same reason every tick.
        state.idleSince = now()
        const reason = blockers.join('; ')
        if (reason !== state.lastBlockers) {
          state.lastBlockers = reason
          log('info', 'idle, but no power action will be performed', { blockers })
        }
        publish('blocked: ' + reason)
        return
      }

      if (cfg.requireUserAway) {
        const away = await power.userAwayMs()
        if (!stillReady()) return
        if (away && away.error) log('warn', 'last-input probe failed: ' + messageOf(away.error))
        const idleMs = away && typeof away.value === 'number' ? away.value : null
        if (idleMs !== null && idleMs >= 0 && idleMs < awayMs) {
          state.idleSince = now()
          log('info', 'idle, but the user is still active at the keyboard', {
            awaySeconds: Math.round(idleMs / 1000),
            requiredAwaySeconds: Math.round(awayMs / 1000),
          })
          publish('deferred: user is active')
          return
        }
      }

      const trigger = actionTrigger()
      if (trigger !== null) perform(trigger)
    } catch (error) {
      log('error', 'evaluation failed: ' + messageOf(error))
    } finally {
      state.evaluating = false
    }
  }

  // ---- Activation ----------------------------------------------------------

  function activate() {
    if (!cfg.enabled) {
      log('info', 'plugin is disabled by config; no listener or countdown runs')
      publish('disabled')
      return false
    }
    if (power.platform !== 'win32') {
      log('warn', 'this plugin performs Windows power actions only; nothing will be performed on ' + power.platform)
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
    return true
  }

  function dispose() {
    state.disposed = true
  }

  return {
    tick,
    tickMs,
    activate,
    dispose,
    log,
    publish,
    snapshot,
    setArmed,
    setTimer,
    markWaiting,
    clearWaiting,
    handleAgentStatus,
    handleAgentDisposed,
    handleJobEvent,
    isEnabled: () => cfg.enabled,
  }
}

function messageOf(error) {
  if (error && typeof error === 'object' && 'message' in error) return String(error.message)
  return String(error)
}
