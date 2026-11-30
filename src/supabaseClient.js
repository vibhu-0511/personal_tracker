import { createClient } from '@supabase/supabase-js'
import { installAuthMirror } from './platform/authMirror.js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
if (!url || !anonKey) {
  throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY — check your .env file.')
}

export const supabase = createClient(url, anonKey)

// Native app only (no-op on the web): restore the login from the iOS Keychain.
installAuthMirror(supabase)
