import test from 'node:test'
import assert from 'node:assert/strict'
import { isNative, hideKeyboard, setStatusBarStyle, impact, secureGet, secureSet, secureRemove } from '../src/platform/index.js'

const nativeWin = { Capacitor: { isNativePlatform: () => true } }

// Stub plugin modules keyed like native.js LOADERS; every call is recorded.
function stubLoad() {
  const calls = []
  const store = new Map()
  const mods = {
    haptics: {
      ImpactStyle: { Light: 'LIGHT', Medium: 'MEDIUM', Heavy: 'HEAVY' },
      Haptics: { impact: async (o) => calls.push(['impact', o]) },
    },
    keyboard: { Keyboard: { hide: async () => calls.push(['hide']) } },
    statusBar: {
      Style: { Dark: 'DARK', Light: 'LIGHT' },
      StatusBar: { setStyle: async (o) => calls.push(['setStyle', o]) },
    },
    secureStorage: {
      SecureStorage: {
        getItem: async (k) => store.get(k) ?? null,
        setItem: async (k, v) => store.set(k, v),
        removeItem: async (k) => store.delete(k),
      },
    },
  }
  return { load: async (name) => mods[name], calls, store }
}

test('isNative: false on the web, in node and when the check throws', () => {
  assert.equal(isNative({}), false)
  assert.equal(isNative(), false)
  assert.equal(isNative({ Capacitor: { isNativePlatform: () => { throw new Error('x') } } }), false)
  assert.equal(isNative(nativeWin), true)
})

test('web (no Capacitor): every adapter resolves to its fallback and never loads a plugin', async () => {
  let loads = 0
  const opts = { win: {}, load: async () => { loads++ } }
  assert.equal(await impact('heavy', opts), false)
  assert.equal(await hideKeyboard(opts), false)
  assert.equal(await setStatusBarStyle(true, opts), false)
  assert.equal(await secureGet('k', opts), null)
  assert.equal(await secureSet('k', 'v', opts), false)
  assert.equal(await secureRemove('k', opts), false)
  assert.equal(loads, 0)
})

test('native: adapters delegate to the stubbed plugins', async () => {
  const { load, calls, store } = stubLoad()
  const opts = { win: nativeWin, load }
  assert.equal(await impact('heavy', opts), true)
  assert.equal(await impact('unknown-style', opts), true)
  assert.equal(await hideKeyboard(opts), true)
  assert.equal(await setStatusBarStyle(true, opts), true)
  assert.deepEqual(calls, [
    ['impact', { style: 'HEAVY' }],
    ['impact', { style: 'LIGHT' }],
    ['hide'],
    ['setStyle', { style: 'DARK' }],
  ])
  assert.equal(await secureSet('k', 'v', opts), true)
  assert.equal(store.get('k'), 'v')
  assert.equal(await secureGet('k', opts), 'v')
  assert.equal(await secureRemove('k', opts), true)
  assert.equal(await secureGet('k', opts), null)
})

test('native: a failing plugin resolves to the fallback instead of throwing', async () => {
  const opts = { win: nativeWin, load: async () => { throw new Error('plugin missing') } }
  assert.equal(await impact('light', opts), false)
  assert.equal(await secureGet('k', opts), null)
})
