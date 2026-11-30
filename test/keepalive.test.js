import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createKeepaliveHandler } from '../api/keepalive.js'

const env = { CRON_SECRET: 's3cret', VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_ANON_KEY: 'anon' }

function mockRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k] = v },
    status(c) { this.statusCode = c; return this },
    json(b) { this.body = b; return this },
  }
}

// Stub client: records the table it was asked about and answers with `result`.
function stubClient(result = { error: null }) {
  const calls = []
  const createClient = (url, key) => ({
    from(table) {
      calls.push({ url, key, table })
      return { select: () => ({ limit: async () => result }) }
    },
  })
  return { createClient, calls }
}

const req = (authorization, method = 'GET') => ({ method, headers: authorization ? { authorization } : {} })

test('401 without the bearer secret, and Supabase is not queried', async () => {
  const { createClient, calls } = stubClient()
  const h = createKeepaliveHandler({ env, createClient })
  for (const auth of [undefined, 'Bearer wrong', 's3cret-but-no-bearer-prefix-x']) {
    const res = mockRes()
    await h(req(auth), res)
    assert.equal(res.statusCode, 401)
  }
  assert.equal(calls.length, 0)
})

test('401 when CRON_SECRET is not set, even with a token (fail-closed)', async () => {
  const { createClient } = stubClient()
  const h = createKeepaliveHandler({ env: { ...env, CRON_SECRET: '' }, createClient })
  const res = mockRes()
  await h(req('Bearer '), res)
  assert.equal(res.statusCode, 401)
})

test('200 with the secret, after one kv_store query', async () => {
  const { createClient, calls } = stubClient()
  const h = createKeepaliveHandler({ env, createClient })
  const res = mockRes()
  await h(req('Bearer s3cret'), res)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body, { ok: true })
  assert.deepEqual(calls, [{ url: env.VITE_SUPABASE_URL, key: 'anon', table: 'kv_store' }])
  assert.equal(res.headers['Cache-Control'], 'no-store')
})

test('502 when the Supabase query fails', async () => {
  const { createClient } = stubClient({ error: { message: 'down' } })
  const h = createKeepaliveHandler({ env, createClient })
  const res = mockRes()
  const orig = console.error
  console.error = () => {}
  try { await h(req('Bearer s3cret'), res) } finally { console.error = orig }
  assert.equal(res.statusCode, 502)
})

test('405 for non-GET', async () => {
  const res = mockRes()
  await createKeepaliveHandler({ env, createClient: stubClient().createClient })(req('Bearer s3cret', 'POST'), res)
  assert.equal(res.statusCode, 405)
})

test('vercel.json has exactly one daily cron for /api/keepalive', () => {
  const crons = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).crons
  const mine = crons.filter((c) => c.path === '/api/keepalive')
  assert.equal(mine.length, 1)
  // minute hour * * *  -> once a day (Hobby plan allows daily only)
  assert.match(mine[0].schedule, /^\d{1,2} \d{1,2} \* \* \*$/)
})
