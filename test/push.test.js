import test from 'node:test'
import assert from 'node:assert/strict'
import { createPushHandler, memoryPushStorage, parseSubscription } from '../api/push.js'

const env = {
  OWNER_USER_ID: 'owner-1',
  VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:owner@example.com',
}
const okVerifier = async () => 'owner-1'
const sub = (n) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: `p${n}`, auth: `a${n}` } })

function mockRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k] = v },
    status(c) { this.statusCode = c; return this },
    json(b) { this.body = b; return this },
    end() {},
  }
}
const mkReq = (body, headers = { authorization: 'Bearer tok' }) => ({ method: 'POST', headers, body })

async function call(h, body, headers) {
  const res = mockRes()
  await h(mkReq(body, headers), res)
  return res
}

test('403 for a non-owner token or no token; nothing stored', async () => {
  const storage = memoryPushStorage()
  const intruder = createPushHandler({ verifier: async () => 'intruder', env, storage })
  assert.equal((await call(intruder, { action: 'subscribe', subscription: sub(1) })).statusCode, 403)
  const anon = createPushHandler({ verifier: okVerifier, env, storage })
  assert.equal((await call(anon, { action: 'subscribe', subscription: sub(1) }, {})).statusCode, 403)
  assert.equal(storage.rows.size, 0)
})

test('owner subscribe: 200 and a stored row', async () => {
  const storage = memoryPushStorage()
  const h = createPushHandler({ verifier: okVerifier, env, storage })
  const res = await call(h, { action: 'subscribe', subscription: sub(1) })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(await storage.list('owner-1'), [{ endpoint: sub(1).endpoint, p256dh: 'p1', auth: 'a1' }])
})

test('400 for a bad subscription or unknown action', async () => {
  const h = createPushHandler({ verifier: okVerifier, env, storage: memoryPushStorage() })
  assert.equal((await call(h, { action: 'subscribe', subscription: { endpoint: 'http://x', keys: {} } })).statusCode, 400)
  assert.equal((await call(h, { action: 'nope' })).statusCode, 400)
  assert.throws(() => parseSubscription({ endpoint: 'https://x', keys: { p256dh: 'p' } }), /keys/)
})

test('send: pushes to every device and deletes expired (410/404) subscriptions', async () => {
  const storage = memoryPushStorage()
  for (const n of [1, 2, 3, 4]) await storage.save('owner-1', parseSubscription(sub(n)))
  const calls = []
  const sendNotification = async (s, payload, options) => {
    calls.push({ s, payload, options })
    if (s.endpoint.endsWith('/2')) throw Object.assign(new Error('gone'), { statusCode: 410 })
    if (s.endpoint.endsWith('/3')) throw Object.assign(new Error('not found'), { statusCode: 404 })
  }
  const h = createPushHandler({ verifier: okVerifier, env, storage, sendNotification })
  const res = await call(h, { action: 'send', title: 'Hi', body: 'Test', url: '/#/life' })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body, { sent: 2, removed: 2, failed: 0 })
  assert.deepEqual([...storage.rows.keys()].sort(), [sub(1).endpoint, sub(4).endpoint])
  assert.deepEqual(JSON.parse(calls[0].payload), { title: 'Hi', body: 'Test', url: '/#/life' })
  assert.deepEqual(calls[0].options.vapidDetails, { subject: env.VAPID_SUBJECT, publicKey: 'pub', privateKey: 'priv' })
})

test('send: other errors are counted, the row is kept', async () => {
  const storage = memoryPushStorage()
  await storage.save('owner-1', parseSubscription(sub(1)))
  const sendNotification = async () => { throw Object.assign(new Error('boom'), { statusCode: 500 }) }
  const h = createPushHandler({ verifier: okVerifier, env, storage, sendNotification })
  const orig = console.error
  console.error = () => {}
  let res
  try { res = await call(h, { action: 'send' }) } finally { console.error = orig }
  assert.deepEqual(res.body, { sent: 0, removed: 0, failed: 1 })
  assert.equal(storage.rows.size, 1)
})

test('send: 500 when VAPID keys are missing, and nothing is sent', async () => {
  let sent = 0
  const h = createPushHandler({
    verifier: okVerifier, env: { OWNER_USER_ID: 'owner-1' }, storage: memoryPushStorage(),
    sendNotification: async () => { sent++ },
  })
  const res = await call(h, { action: 'send' })
  assert.equal(res.statusCode, 500)
  assert.equal(sent, 0)
})

test('405 for GET', async () => {
  const res = mockRes()
  await createPushHandler({ verifier: okVerifier, env, storage: memoryPushStorage() })({ method: 'GET', headers: {} }, res)
  assert.equal(res.statusCode, 405)
})
