/**
 * Shared, dependency-free fixtures for the node:test suite.
 * No helper here ever starts a real power command.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createController } from '../lib/controller.js'
import { createDiagnostics } from '../lib/diagnostics.js'
import { POWER_COMMANDS } from '../lib/power.js'

export function makeTempDir(t, prefix = 'dsh-power-idle-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // A live timer or a handle may still hold the directory on Windows.
    }
  })
  return dir
}

export function fakePower(options = {}) {
  const power = {
    platform: 'win32',
    calls: [],
    hibernationCalls: 0,
    awayCalls: 0,
    hibernate: options.hibernate ?? true,
    idleMs: options.idleMs ?? Number.MAX_SAFE_INTEGER,
    commandFor(action) {
      return POWER_COMMANDS[action]
    },
    run(action, done) {
      power.calls.push(action)
      done({ error: null, stderr: '' })
    },
    async hibernationEnabled() {
      power.hibernationCalls += 1
      return power.hibernate
    },
    async userAwayMs() {
      power.awayCalls += 1
      return { value: power.idleMs, error: null }
    },
  }
  return power
}

export function controllerHarness(t, options = {}) {
  const {
    config = {},
    agents = [],
    jobs,
    power = fakePower(),
    start = 1_000_000,
  } = options
  const dir = makeTempDir(t)
  const diagnostics = createDiagnostics(dir)
  let time = start
  const clock = {
    get now() {
      return time
    },
    advance(ms) {
      time += ms
    },
    set(value) {
      time = value
    },
  }
  const view = { agents, jobs }
  const agentsService = { list: () => view.agents }
  const controller = createController({
    config,
    diagnostics,
    power,
    getAgents: () => agentsService,
    getJobs: () => view.jobs,
    now: () => clock.now,
  })
  controller.activate()

  return {
    controller,
    clock,
    dir,
    diagnostics,
    power,
    view,
    statusPath: join(dir, 'status.json'),
    status() {
      return JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8'))
    },
    events() {
      return readFileSync(join(dir, 'events.ndjson'), 'utf8')
    },
  }
}

export function fakeResponse() {
  let resolveEnded
  const ended = new Promise((resolve) => {
    resolveEnded = resolve
  })
  const response = {
    statusCode: 0,
    headers: null,
    body: '',
    ended,
    writeHead(status, headers) {
      this.statusCode = status
      this.headers = headers
      return this
    },
    end(payload) {
      this.body = String(payload ?? '')
      resolveEnded(this)
      return this
    },
    json() {
      return JSON.parse(this.body)
    },
  }
  return response
}

/**
 * Minimal Cordis-shaped context for exercising index.js end to end.
 * Real timers still exist; tests use a huge tick interval and dispose them.
 */
export function createFakeContext({ agents, jobs } = {}) {
  const services = {
    agents: agents || { list: () => [] },
    jobs,
    webServer: {
      routes: [],
      register(route) {
        this.routes.push(route)
        return () => {
          const index = this.routes.indexOf(route)
          if (index >= 0) this.routes.splice(index, 1)
        }
      },
    },
  }
  const listeners = new Map()
  const effects = []

  function effect(fn) {
    const cleanup = fn()
    if (typeof cleanup === 'function') effects.push(cleanup)
    return () => {
      const index = effects.indexOf(cleanup)
      if (index >= 0) effects.splice(index, 1)
      cleanup()
    }
  }

  const ctx = {
    get(name) {
      return services[name]
    },
    on(name, listener) {
      const list = listeners.get(name) || []
      list.push(listener)
      listeners.set(name, list)
      return () => {
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
      }
    },
    effect,
    inject(names, callback) {
      const scope = { ...services, effect }
      if (names.every((name) => services[name])) callback(scope)
      return () => {}
    },
  }

  return {
    ctx,
    services,
    listeners,
    effects,
    dispose() {
      while (effects.length > 0) {
        const cleanup = effects.pop()
        try {
          cleanup()
        } catch {
          // Keep dismantling the fixture.
        }
      }
      listeners.clear()
    },
  }
}
