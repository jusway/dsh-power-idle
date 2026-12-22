/**
 * Verification harness for dsh-power-idle's host half (node builtins only).
 * Builds a fake Cordis context, then exercises the human-wait rule:
 *   running agent + pending approval  => not counted as running work
 *   approval resolved                 => counted as running again
 * Run with `npm test` (or `node test/logic-test.mjs`).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const profileDir = mkdtempSync(join(tmpdir(), 'power-idle-test-'))
process.env.DSH_PROFILE_DIR = profileDir

const pluginEntry = fileURLToPath(new URL('../index.js', import.meta.url))
const plugin = await import(pathToFileURL(pluginEntry).href)

const listeners = new Map()
const agents = { list: () => [{ id: 'session-test', status: 'running' }] }
const jobs = { events: { subscribe: () => () => {} } }
const ctx = {
  get(name) {
    if (name === 'agents') return agents
    if (name === 'jobs') return jobs
    if (name === 'webServer') return undefined
    return undefined
  },
  on(name, listener) {
    const list = listeners.get(name) ?? []
    list.push(listener)
    listeners.set(name, list)
    return () => {}
  },
  effect(fn) {
    const dispose = fn()
    return () => {
      if (typeof dispose === 'function') dispose()
    }
  },
}

plugin.apply(ctx, { graceSeconds: 0, requireUserAway: false, tickSeconds: 1 })
const statusPath = join(profileDir, 'plugin-data', 'dsh-power-idle', 'status.json')
const read = () => JSON.parse(readFileSync(statusPath, 'utf8'))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  console.log((ok ? 'PASS ' : 'FAIL ') + label + ' -> ' + JSON.stringify(actual))
  if (!ok) process.exitCode = 1
}

await sleep(1300)
check('running, no wait: work sessions', read().runningSessions, ['session-test'])
check('running, no wait: parked sessions', read().waitingSessions, [])

const approval = listeners.get('approval/request') || []
check('approval listener registered', approval.length, 1)
let release
const pending = approval[0]({ agent: { id: 'session-test' }, toolName: 'pwsh' }, () =>
  new Promise((resolve) => {
    release = resolve
  }),
)
await sleep(1300)
check('approval pending: work sessions', read().runningSessions, [])
check('approval pending: parked sessions', read().waitingSessions, ['session-test'])

release({ type: 'allowed-once' })
await pending
await sleep(1300)
check('approval resolved: work sessions', read().runningSessions, ['session-test'])
check('approval resolved: parked sessions', read().waitingSessions, [])

const questions = listeners.get('user-questions/request') || []
check('question listener registered', questions.length, 1)
let releaseQuestion
const pendingQuestion = questions[0]({ questions: [], agent: { id: 'session-test' } }, () =>
  new Promise((resolve) => {
    releaseQuestion = resolve
  }),
)
await sleep(1300)
check('question pending: work sessions', read().runningSessions, [])
check('question pending: parked sessions', read().waitingSessions, ['session-test'])
releaseQuestion({ answers: [] })
await pendingQuestion
await sleep(1300)
check('question resolved: work sessions', read().runningSessions, ['session-test'])

try {
  rmSync(profileDir, { recursive: true, force: true })
} catch {
  // The live timer may still hold the directory handle on Windows.
}

// ---- Phase 2: enabled: false must publish a disabled state and stay inert ----
const idleListeners = new Map()
const idleCtx = {
  get(name) {
    if (name === 'agents') return agents
    if (name === 'jobs') return jobs
    return undefined
  },
  on(name, listener) {
    const list = idleListeners.get(name) ?? []
    list.push(listener)
    idleListeners.set(name, list)
    return () => {}
  },
  effect(fn) {
    const dispose = fn()
    return () => { if (typeof dispose === 'function') dispose() }
  },
}
plugin.apply(idleCtx, { enabled: false, requireUserAway: false, tickSeconds: 1 })
await sleep(400)
const disabled = read()
check('disabled config: status reason', disabled.reason, 'disabled')
check('disabled config: enabled flag', disabled.enabled, false)
check('disabled config: no approval listener', idleListeners.get('approval/request') ?? [], [])

console.log(process.exitCode ? 'RESULT: FAILED' : 'RESULT: all checks passed')
