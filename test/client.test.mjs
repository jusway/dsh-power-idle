import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('client factory registers the More-menu row and follows the active locale', () => {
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

  let slotName = ''
  let registration = null
  const locale = { active: 'zh-CN' }
  const ctx = {
    locale: { getLocale: () => locale },
    slots: {
      inject(name, callback) {
        slotName = name
        callback()
      },
      register(options, component) {
        registration = { options, component }
        return () => {}
      },
    },
  }
  mod.apply(ctx)

  assert.equal(slotName, 'sidebar.panellist.actions')
  assert.equal(registration.options.id, 'power-idle')
  assert.equal(typeof registration.component, 'function')
  assert.equal(registration.options.label(), '下班自动休眠（一次性）')
  locale.active = 'en-US'
  assert.equal(registration.options.label(), 'Sleep after work, once')
})
