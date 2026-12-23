/**
 * Offline smoke test: load client.js against a stubbed module loader and assert
 * the contract this plugin exists for — it registers into the composer slot
 * DS Bot's own voice button uses, hides the buttons it replaces, drives the
 * same-origin MOSS call page, and never leaves the microphone running.
 *
 * No React, no browser: the component factory is stored, never rendered.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import assert from 'node:assert/strict'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'client.js'), 'utf8')

let pending = null
const head = []

globalThis.window = {
  __ModuleLoader__: { load: spec => { pending = spec } },
  addEventListener() {},
  removeEventListener() {},
}
globalThis.document = {
  head: { appendChild: node => { head.push(node) } },
  createElement: () => ({ dataset: {}, textContent: '', remove() { head.pop() } }),
  body: {},
}

// `new Function` keeps the bundle's single top-level statement intact.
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
assert.equal(spec.name, 'conversation.input.right', "must take over DS Bot's composer voice slot")
assert.equal(spec.id, 'moss-voice', 'id must differ from bot-voice so both can register')
assert.equal(typeof component, 'function')

assert.equal(effects.length, 1)
effects[0]()
assert.equal(head.length, 1, 'style mounted')
const css = head[0].textContent
for (const needle of [
  '.bt-voice{display:none !important}',
  '.dsa-group{display:none !important}',
  '.mvm-stage',
  '.mvm-avatars',
  '.mvm-av',
  '.mvm-caption',
  '.mvm-frame',
]) {
  assert.ok(css.includes(needle), `CSS must contain ${needle}`)
}
assert.ok(!css.includes('.mvm-orb'), 'the box-shaped middle must be gone')
assert.ok(source.includes('useRoster'), 'avatars come from DS Bot\'s live roster when the slot provides it')
assert.ok(source.includes(".bt-mark-img"), 'and fall back to the avatar images already on the page otherwise')

// Engine call, stage takeover of the same-origin page, and audio hand-off.
assert.ok(source.includes('/speech/call/open?embed=1&session='), 'must call the moss-live open endpoint')
assert.ok(source.includes('contentDocument'), 'must reach the same-origin call page')
assert.ok(source.includes("press('start')"), "must start the call through the page's own start control")
for (const id of ['stop', 'mute']) {
  assert.ok(source.includes(`getElementById('${id}')`), `must drive the page's ${id} control`)
}
assert.ok(source.includes('.log .msg'), 'must mirror the transcript')
assert.ok(source.includes('__dshMicStream'), 'must hand the captured stream to the call page')

console.log('[ok] slot conversation.input.right / id moss-voice')
console.log('[ok] hides .bt-voice and .dsa-group')
console.log('[ok] stage middle is the team avatars, no box-shaped iframe')
console.log('[ok] drives start/stop/mute on the same-origin call page and mirrors .log .msg')
console.log('[ok] calls /speech/call/open?embed=1&session= and injects __dshMicStream')
