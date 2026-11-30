import { createHash, timingSafeEqual } from 'node:crypto'
import { extractBearerToken } from './_lib/auth.js'
import { setCache } from './_lib/http.js'

// Daily Vercel cron target (vercel.json "crons") that runs one light Supabase query so
// the free-tier project is not paused after a week without activity.
// Vercel sends `Authorization: Bearer <CRON_SECRET>` on cron calls; anything else is
// 401, and so is every call while CRON_SECRET is unset (fail-closed).
// ponytail: uses the anon key, so RLS returns zero rows; the request still reaches
// Postgres. If Supabase ever stops counting that as activity, switch to a service key.

// Compare fixed-length digests so the check is constant-time for any input length.
function sameSecret(a, b) {
  const h = (s) => createHash('sha256').update(String(s)).digest()
  return timingSafeEqual(h(a), h(b))
}

export function createKeepaliveHandler({ env, createClient } = {}) {
  return async function handler(req, res) {
    const e = env || process.env
    setCache(res)
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET')
      return res.status(405).json({ error: 'GET only' })
    }

    const secret = e.CRON_SECRET
    const token = extractBearerToken(req)
    if (!secret || !token || !sameSecret(token, secret)) {
      return res.status(401).json({ error: 'Unauthorized' })
    }

    const url = e.VITE_SUPABASE_URL
    const anonKey = e.VITE_SUPABASE_ANON_KEY
    if (!url || !anonKey) return res.status(500).json({ error: 'Supabase is not configured' })

    try {
      const make = createClient || (await import('@supabase/supabase-js')).createClient
      const supabase = make(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
      const { error } = await supabase.from('kv_store').select('updated_at').limit(1)
      if (error) throw new Error(error.message)
      return res.status(200).json({ ok: true })
    } catch (err) {
      console.error('keepalive failed', err)
      return res.status(502).json({ error: 'Supabase query failed' })
    }
  }
}

export default createKeepaliveHandler()
