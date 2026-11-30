import { isNative } from './native.js'
import { secureGet, secureSet, secureRemove } from './secureStorage.js'

// Native app only: iOS can clear the web view's localStorage, which signs the owner out.
// The refresh token and user id are mirrored to the Keychain, and restored on boot when
// localStorage has no Supabase session. supabase-js keeps using localStorage as before,
// because public/dsa/mastery-map.html reads the same session from there.
// Uses refreshSession, not setSession: setSession needs an access token, and only the
// refresh token is stored.

export const MIRROR_KEY = 'forge_auth_mirror'

export function pickMirror(session) {
  const refresh_token = session?.refresh_token
  const user_id = session?.user?.id
  if (typeof refresh_token !== 'string' || !refresh_token || typeof user_id !== 'string') return null
  return { refresh_token, user_id }
}

function hasLocalSession(win) {
  try {
    const ls = win.localStorage
    for (let i = 0; i < ls.length; i++) {
      if (/^sb-.+-auth-token$/.test(ls.key(i))) return true
    }
    return false
  } catch {
    return true // cannot tell, so do not overwrite whatever is there
  }
}

export function mirrorSession(session, opts) {
  const m = pickMirror(session)
  return m ? secureSet(MIRROR_KEY, JSON.stringify(m), opts) : Promise.resolve(false)
}

// Resolves true when a session was restored from the Keychain.
export async function restoreSession(supabase, opts = {}) {
  const win = opts.win ?? globalThis
  if (!isNative(win) || hasLocalSession(win)) return false
  let m
  try {
    m = JSON.parse(await secureGet(MIRROR_KEY, opts))
  } catch {
    return false
  }
  if (!m?.refresh_token) return false
  try {
    const { error } = await supabase.auth.refreshSession({ refresh_token: m.refresh_token })
    return !error
  } catch {
    return false
  }
}

// Restore once, then keep the mirror current: refresh tokens rotate on every refresh.
// The mirror is dropped only on an explicit sign-out, so an offline boot keeps it.
// Returns null on the web (nothing runs), else a promise of the restore result.
export function installAuthMirror(supabase, opts = {}) {
  if (!isNative(opts.win ?? globalThis)) return null
  return restoreSession(supabase, opts).finally(() => {
    supabase.auth.onAuthStateChange((event, session) => {
      if (session) mirrorSession(session, opts)
      else if (event === 'SIGNED_OUT') secureRemove(MIRROR_KEY, opts)
    })
  })
}
