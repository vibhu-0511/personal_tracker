import { applyCors, handlePreflight, readJsonBody, HttpError } from './_lib/http.js'
import { isOwner } from './_lib/auth.js'

// Owner-only Web Push endpoint. POST JSON:
//   { action: 'subscribe', subscription: { endpoint, keys: { p256dh, auth } } }  store this device
//   { action: 'send', title?, body?, url? }   push to every stored device; 404/410 rows are deleted
// Rows live in public.push_subscriptions (supabase/push_subscriptions.sql), read and written
// with the caller's own JWT so RLS applies and no service-role key is needed.
// Sending needs VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (owner task P5-U2).
// Timed reminders need minute-level scheduling, which Vercel Hobby cron cannot do; this
// endpoint only sends on demand.

export const BODY_LIMIT_BYTES = 16 * 1024
const MAX_FIELD = { endpoint: 2048, key: 256, title: 120, body: 500, url: 2048 }

function send(res, status, payload) {
  return res.status(status).json(payload)
}

const shortString = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max

function isHttpsUrl(v) {
  try {
    return new URL(v).protocol === 'https:'
  } catch {
    return false
  }
}

// Returns { endpoint, p256dh, auth } or throws HttpError(400).
export function parseSubscription(sub) {
  const endpoint = sub?.endpoint
  const p256dh = sub?.keys?.p256dh
  const auth = sub?.keys?.auth
  if (!shortString(endpoint, MAX_FIELD.endpoint) || !isHttpsUrl(endpoint)) {
    throw new HttpError(400, 'Invalid subscription endpoint')
  }
  if (!shortString(p256dh, MAX_FIELD.key) || !shortString(auth, MAX_FIELD.key)) {
    throw new HttpError(400, 'Invalid subscription keys')
  }
  return { endpoint, p256dh, auth }
}

function parseMessage(body) {
  const msg = {}
  for (const f of ['title', 'body', 'url']) {
    if (body[f] === undefined) continue
    if (typeof body[f] !== 'string' || body[f].length > MAX_FIELD[f]) throw new HttpError(400, `Invalid ${f}`)
    msg[f] = body[f]
  }
  return msg
}

// Storage adapter over a Supabase client built with the caller's JWT.
export function supabasePushStorage(supabase, { table = 'push_subscriptions' } = {}) {
  const check = (error, what) => {
    if (error) throw new Error(`push ${what} failed: ${error.message}`)
  }
  return {
    async save(userId, s) {
      const { error } = await supabase
        .from(table)
        .upsert({ user_id: userId, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, { onConflict: 'endpoint' })
      check(error, 'save')
    },
    async list(userId) {
      const { data, error } = await supabase.from(table).select('endpoint, p256dh, auth').eq('user_id', userId)
      check(error, 'list')
      return data
    },
    async remove(userId, endpoint) {
      const { error } = await supabase.from(table).delete().eq('user_id', userId).eq('endpoint', endpoint)
      check(error, 'remove')
    },
  }
}

// In-memory adapter for tests and local development.
export function memoryPushStorage() {
  const rows = new Map() // endpoint -> { userId, endpoint, p256dh, auth }
  return {
    rows,
    async save(userId, s) {
      rows.set(s.endpoint, { userId, ...s })
    },
    async list(userId) {
      return [...rows.values()]
        .filter((r) => r.userId === userId)
        .map(({ endpoint, p256dh, auth }) => ({ endpoint, p256dh, auth }))
    },
    async remove(userId, endpoint) {
      if (rows.get(endpoint)?.userId === userId) rows.delete(endpoint)
    },
  }
}

async function defaultStorage(req, e) {
  const url = e.VITE_SUPABASE_URL
  const anonKey = e.VITE_SUPABASE_ANON_KEY
  const authorization = req?.headers?.authorization
  if (!url || !anonKey || typeof authorization !== 'string') return null
  const { createClient } = await import('@supabase/supabase-js')
  const supabase = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return supabasePushStorage(supabase)
}

async function defaultSender() {
  const { sendNotification } = await import('web-push')
  return sendNotification
}

// Factory so tests inject the verifier, env, storage and sender (web-push's sendNotification
// signature: (subscription, payload, options) -> Promise, rejects with { statusCode }).
export function createPushHandler({ verifier, env, storage, sendNotification } = {}) {
  return async function handler(req, res) {
    const e = env || process.env
    if (handlePreflight(req, res, e)) return
    applyCors(req, res, e)
    res.setHeader('Cache-Control', 'no-store')

    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' })
    if (!(await isOwner(req, { env: e, verifier }))) return send(res, 403, { error: 'Not authorized' })
    const userId = e.OWNER_USER_ID

    try {
      const body = await readJsonBody(req, { limit: BODY_LIMIT_BYTES })
      const store = typeof storage === 'function' ? await storage(req, e) : storage || (await defaultStorage(req, e))
      if (!store) return send(res, 500, { error: 'Push storage is not configured' })

      if (body.action === 'subscribe') {
        const sub = parseSubscription(body.subscription)
        await store.save(userId, sub)
        return send(res, 200, { ok: true })
      }

      if (body.action === 'send') {
        const msg = parseMessage(body)
        const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = e
        if (!publicKey || !privateKey || !subject) return send(res, 500, { error: 'Push is not configured' })
        const push = sendNotification || (await defaultSender())
        const payload = JSON.stringify(msg)
        const options = { vapidDetails: { subject, publicKey, privateKey }, TTL: 3600 }
        let sent = 0
        let removed = 0
        let failed = 0
        for (const row of await store.list(userId)) {
          const subscription = { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }
          try {
            await push(subscription, payload, options)
            sent++
          } catch (err) {
            // 404/410: the browser dropped this subscription for good.
            if (err?.statusCode === 404 || err?.statusCode === 410) {
              await store.remove(userId, row.endpoint)
              removed++
            } else {
              console.error('push send failed', err?.statusCode, err?.message)
              failed++
            }
          }
        }
        return send(res, 200, { sent, removed, failed })
      }

      return send(res, 400, { error: 'Unknown action' })
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message })
      console.error('push handler error', err)
      return send(res, 500, { error: 'Push failed' })
    }
  }
}

export default createPushHandler()
