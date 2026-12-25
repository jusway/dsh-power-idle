import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('client factory registers both More-menu rows and the countdown overlay in both locales', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const definitions = []
  const load = new Function('window', 'document', 'URL', source)
  load(
    {
      __ModuleLoader__: {
        load(definition) {
          definitions.push(definition)
        },
      },
    },
    { baseURI: 'http://127.0.0.1:1985/' },
    URL,
  )

  assert.equal(definitions.length, 1)
  assert.equal(definitions[0].id, packageJson.name)

  const fakeReact = { createElement: () => null }
  const mod = definitions[0].factory((name) => {
    if (name === 'react') return fakeReact
    throw new Error('unexpected browser import: ' + name)
  })
  assert.deepEqual(mod.inject, ['slots', 'locale'])

  const registrations = []
  const locale = { active: 'zh-CN' }
  const ctx = {
    locale: { getLocale: () => locale },
    slots: {
      inject(name, callback) {
        callback()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  mod.apply(ctx)

  assert.deepEqual(
    registrations.map(({ options }) => [options.name, options.id, options.order]),
    [
      ['sidebar.panellist.actions', 'power-idle', 100],
      ['sidebar.panellist.actions', 'power-idle-timer', 110],
      ['shell.overlay', 'power-idle-timer-dialog', 1000],
    ],
  )
  for (const { component } of registrations) assert.equal(typeof component, 'function')
  assert.equal(registrations[0].options.label(), '下班自动休眠（一次性）')
  assert.equal(registrations[1].options.label(), '定时自动休眠…')
  assert.equal(registrations[2].options.label(), '定时自动休眠')

  locale.active = 'en-US'
  assert.equal(registrations[0].options.label(), 'Sleep after work, once')
  assert.equal(registrations[1].options.label(), 'Schedule auto-sleep…')
  assert.equal(registrations[2].options.label(), 'Schedule auto-sleep')
})
