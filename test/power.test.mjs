import test from 'node:test'
import assert from 'node:assert/strict'
import { POWER_COMMANDS, createPowerTools, parseHibernateEnabled } from '../lib/power.js'

test('registry parsing distinguishes enabled, disabled, and unreadable output', () => {
  assert.equal(parseHibernateEnabled('    HibernateEnabled    REG_DWORD    0x1'), true)
  assert.equal(parseHibernateEnabled('    HibernateEnabledDefault    REG_DWORD    0x0'), false)
  assert.equal(parseHibernateEnabled('garbage'), null)
  assert.equal(parseHibernateEnabled(undefined), null)
})

test('power commands map to the documented Windows actions', () => {
  assert.deepEqual(POWER_COMMANDS.hibernate, { file: 'shutdown.exe', args: ['/h'] })
  assert.deepEqual(POWER_COMMANDS.shutdown, { file: 'shutdown.exe', args: ['/s', '/t', '0'] })
  assert.deepEqual(POWER_COMMANDS.lock, { file: 'rundll32.exe', args: ['user32.dll,LockWorkStation'] })
  assert.equal(POWER_COMMANDS.sleep.file, 'rundll32.exe')
  assert.equal(POWER_COMMANDS.none, undefined)
})

test('run invokes the mapped executable with the mapped arguments and reports its outcome', () => {
  const calls = []
  const tools = createPowerTools({
    platform: 'win32',
    execFile(file, args, options, callback) {
      calls.push({ file, args, options })
      callback(null, '', '')
    },
  })
  let outcome
  tools.run('hibernate', (result) => { outcome = result })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].file, 'shutdown.exe')
  assert.deepEqual(calls[0].args, ['/h'])
  assert.equal(calls[0].options.windowsHide, true)
  assert.equal(outcome.error, null)
  assert.equal(outcome.stderr, '')
})

test('hibernationEnabled caches a positive answer and reports a negative one without caching it', async () => {
  let queries = 0
  let answer = 'HibernateEnabled REG_DWORD 0x1'
  const tools = createPowerTools({
    execFile(file, args, options, callback) {
      queries += 1
      callback(null, answer, '')
    },
  })
  assert.equal(await tools.hibernationEnabled(), true)
  assert.equal(await tools.hibernationEnabled(), true)
  assert.equal(queries, 1)

  answer = 'HibernateEnabled REG_DWORD 0x0'
  const disabled = createPowerTools({
    execFile(file, args, options, callback) {
      callback(null, answer, '')
    },
  })
  assert.equal(await disabled.hibernationEnabled(), false)
  assert.equal(await disabled.hibernationEnabled(), false)
})

test('the last-input probe parses milliseconds, ignores non-Windows, and reports errors', async () => {
  const tools = createPowerTools({
    platform: 'win32',
    execFile(file, args, options, callback) {
      assert.match(file, /powershell\.exe$/i)
      callback(null, '42000\r\n', '')
    },
  })
  assert.deepEqual(await tools.userAwayMs(), { value: 42000, error: null })

  const failing = createPowerTools({
    platform: 'win32',
    execFile(file, args, options, callback) {
      callback(new Error('probe failed'), '', '')
    },
  })
  const failure = await failing.userAwayMs()
  assert.equal(failure.value, null)
  assert.match(failure.error.message, /probe failed/)

  let called = false
  const otherPlatform = createPowerTools({
    platform: 'linux',
    execFile() {
      called = true
    },
  })
  assert.deepEqual(await otherPlatform.userAwayMs(), { value: null, error: null })
  assert.equal(called, false)
})
