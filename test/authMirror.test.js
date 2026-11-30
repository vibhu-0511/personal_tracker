import test from 'node:test'
import assert from 'node:assert/strict'
import { MIRROR_KEY, pickMirror, mirrorSession, restoreSession, installAuthMirror } from '../src/platform/authMirror.js'

function fakeLocalStorage(keys = []) {
  return { length: keys.length, key: (i) => keys[i] ?? null }
}
function nativeEnv({ lsKeys = [], stored } = {}) {
  const store = new Map(stored ? [[MIRROR_KEY, stored]] : [])
  const win = { Capacitor: { isNativePlatform: () => true }, localStorage: fakeLocalStorage(lsKeys) }
  const load = async () => ({
    SecureStorage: {
      getItem: async (k) => store.get(k) ?? null,
      setItem: async (k, v) => store.set(k, v),
      removeItem: async (k) => store.delete(k),
    },
  })
  return { opts: { win, load }, store }
}
function fakeSupabase({ error = null } = {}) {
  const refreshed = []
  let listener
  return {
    refreshed,
    emit: (event, session) => listener(event, session),
    hasListener: () => Boolean(listener),
    auth: {
      refreshSession: async (arg) => { refreshed.push(arg); return { error } },
      onAuthStateChange: (fn) => { listener = fn },
    },
  }
}
const session = {
  access_token: 'a'.repeat(1500), refresh_token: 'r-1', expires_at: 1,
  user: { id: 'user-1', email: 'x@example.com', user_metadata: { big: 'y'.repeat(4000) } },
}

test('only refresh_token and user id are stored, and the entry is under 2 KB', async () => {
  assert.deepEqual(pickMirror(session), { refresh_token: 'r-1', user_id: 'user-1' })
  assert.equal(pickMirror(null), null)
  const { opts, store } = nativeEnv()
  assert.equal(await mirrorSession(session, opts), true)
  const raw = store.get(MIRROR_KEY)
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ['refresh_token', 'user_id'])
  assert.ok(Buffer.byteLength(raw) < 2048)
})

test('native with empty localStorage: the mirrored token is restored', async () => {
  const { opts } = nativeEnv({ stored: JSON.stringify({ refresh_token: 'r-1', user_id: 'user-1' }) })
  const sb = fakeSupabase()
  assert.equal(await restoreSession(sb, opts), true)
  assert.deepEqual(sb.refreshed, [{ refresh_token: 'r-1' }])
})

test('native with a session already in localStorage: nothing is restored', async () => {
  const { opts } = nativeEnv({ lsKeys: ['sb-abc-auth-token'], stored: JSON.stringify({ refresh_token: 'r-1' }) })
  const sb = fakeSupabase()
  assert.equal(await restoreSession(sb, opts), false)
  assert.equal(sb.refreshed.length, 0)
})

test('restore fails safely on a bad mirror or a refresh error', async () => {
  assert.equal(await restoreSession(fakeSupabase(), nativeEnv({ stored: 'not json' }).opts), false)
  assert.equal(await restoreSession(fakeSupabase(), nativeEnv().opts), false)
  const stored = JSON.stringify({ refresh_token: 'r-1', user_id: 'u' })
  assert.equal(await restoreSession(fakeSupabase({ error: { message: 'x' } }), nativeEnv({ stored }).opts), false)
})

test('web: nothing is mirrored or restored', async () => {
  let loads = 0
  const opts = { win: { localStorage: fakeLocalStorage() }, load: async () => { loads++ } }
  const sb = fakeSupabase()
  assert.equal(installAuthMirror(sb, opts), null)
  assert.equal(await mirrorSession(session, opts), false)
  assert.equal(await restoreSession(sb, opts), false)
  assert.equal(sb.hasListener(), false)
  assert.equal(loads, 0)
})

test('install keeps the mirror current and drops it only on sign-out', async () => {
  const { opts, store } = nativeEnv()
  const sb = fakeSupabase()
  await installAuthMirror(sb, opts)
  sb.emit('TOKEN_REFRESHED', { ...session, refresh_token: 'r-2' })
  await new Promise((r) => setImmediate(r))
  assert.equal(JSON.parse(store.get(MIRROR_KEY)).refresh_token, 'r-2')
  sb.emit('INITIAL_SESSION', null) // e.g. offline boot: keep the mirror
  await new Promise((r) => setImmediate(r))
  assert.ok(store.has(MIRROR_KEY))
  sb.emit('SIGNED_OUT', null)
  await new Promise((r) => setImmediate(r))
  assert.equal(store.has(MIRROR_KEY), false)
})
