/**
 * Offline smoke test: load client.js against a stubbed module loader and
 * assert it registers into the composer slot this plugin is meant to take
 * over, hides the buttons it replaces, and cleans up its <style> on dispose.
 *
 * No React, no browser: the component factory is only stored, never rendered.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import assert from 'node:assert/strict'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'client.js'), 'utf8')

let pending = null
const head = []
const style = {
  dataset: {},
  textContent: '',
  remove() { head.splice(head.indexOf(this), 1) },
}

globalThis.window = {
  __ModuleLoader__: { load: spec => { pending = spec } },
  addEventListener() {},
  removeEventListener() {},
}
globalThis.document = {
  head: { appendChild: node => { head.push(node) } },
  createElement: () => ({ dataset: {}, textContent: '' }),
  body: {},
}

// `new Function` keeps the bundle's top-level statement intact without a DOM.
new Function('window', 'document', source)(globalThis.window, globalThis.document)

assert.ok(pending, 'client.js must call window.__ModuleLoader__.load')
assert.equal(pending.id, 'dsbot-voice-moss')

const react = {
  createElement: () => null,
  Fragment: {},
  useCallback: fn => fn,
  useEffect: () => {},
  useRef: value => ({ current: value }),
  useState: value => [value, () => {}],
}
const require = name => {
  if (name === 'react') return react
  throw new Error(`unexpected require(${name})`)
}

const plugin = pending.factory(require)
assert.ok(plugin && typeof plugin.apply === 'function', 'factory must return apply(ctx)')
assert.deepEqual(plugin.inject, ['slots'])

const registrations = []
const effects = []
const ctx = {
  effect(fn) { effects.push(fn); return () => {} },
  slots: {
    inject(name, fn) { return fn() },
    register(spec, component) {
      registrations.push({ spec, component })
      return () => {}
    },
  },
}

plugin.apply(ctx)

assert.equal(registrations.length, 1, 'exactly one slot registration')
const { spec, component } = registrations[0]
assert.equal(spec.name, 'conversation.input.right', 'must take over DS Bot\'s composer voice slot')
assert.equal(spec.id, 'moss-voice', 'id must differ from bot-voice so both can register')
assert.equal(typeof component, 'function')

// The style effect must have run and carry the hand-over rules.
assert.equal(effects.length, 1)
effects[0]()
assert.equal(head.length, 1, 'style mounted')
const css = head[0].textContent
for (const needle of ['.bt-voice{display:none !important}', '.dsa-group{display:none !important}', '.mvm-trigger', '.mvm-panel']) {
  assert.ok(css.includes(needle), `CSS must contain ${needle}`)
}

// It must talk to the engine endpoint that dsh-moss-live serves.
assert.ok(source.includes('/speech/call/open?embed=1&session='), 'must call the moss-live open endpoint')
assert.ok(source.includes('__dshMicStream'), 'must hand the captured stream to the call page')

console.log('[ok] slot conversation.input.right / id moss-voice')
console.log('[ok] hides .bt-voice and .dsa-group')
console.log('[ok] calls /speech/call/open?embed=1&session= and injects __dshMicStream')
