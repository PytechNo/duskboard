import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import Stripe from 'stripe'
import { serve } from './serve'

const require = createRequire(import.meta.url)
const { billing, writable, day } = require('../server/billing.js')
const { openHosted } = require('../server/hosted.js')
const password = 'a long test password'
const temp = () => mkdtemp(join(tmpdir(), 'duskboard-hosted-'))
function settings(dir: string) {
  return {
    DUSKBOARD_ORIGIN: 'https://test.example.org', DUSKBOARD_WORKSPACES: join(dir, 'workspaces'),
    DUSKBOARD_FROM: 'test@example.org', RESEND_API_KEY: 'test', TEST_OUTBOX: join(dir, 'outbox'),
    NODE_OPTIONS: '--import=' + new URL('./mail.mjs', import.meta.url).href,
  }
}
function client(url: string) {
  const get = (path: string, headers = {}) => fetch(url + path, { headers })
  const post = (path: string, body: unknown, headers = {}) => fetch(url + path, { method: 'POST',
    headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const plan = (headers: object) => get('/api/plan', headers).then(r => r.json())
  const agent = (headers: object, tool: string, args = {}) => post('/agent', { tool, args }, headers).then(r => r.json())
  return { get, post, plan, agent }
}
async function cookie(promise: Promise<Response>) {
  const response = await promise
  assert.equal(response.status, 204, await response.text())
  return { cookie: response.headers.get('set-cookie')!.split(';')[0] }
}
async function start(t: TestContext) {
  const dir = await temp()
  const env = settings(dir)
  const server = await serve(dir, env)
  t.after(server.stop)
  const api = client(server.url)
  const token = () => readFile(env.TEST_OUTBOX, 'utf8')
  async function signup(email: string) {
    assert.equal((await api.post('/api/signup', { email })).status, 204)
    const body = { name: email.split('@')[0], password, token: await token() }
    const user = await cookie(api.post('/api/activate', body))
    assert.equal((await api.post('/api/activate', body)).status, 400)
    return user
  }
  const db = new DatabaseSync(join(dir, 'accounts.db'))
  t.after(() => db.close())
  return { ...api, token, signup, dir, db }
}

test('the existing owner, sessions, board and tokens survive migration, restart and self-hosted export', async t => {
  const dir = await temp()
  const old = await serve(dir)
  t.after(old.stop)
  const pass = old.cli('add-user', 'Owner')
  const bearer = { authorization: 'Bearer ' + old.cli('add-token', 'Owner') }
  const existing = await cookie(client(old.url).post('/api/login', { name: 'Owner', password: pass }))
  await client(old.url).agent(bearer, 'create_project', { name: 'Legacy' })
  await client(old.url).agent(bearer, 'create_task', { title: 'Keep this', repos: ['legacy'] })
  old.stop()
  const email = 'owner@example.org'
  await assert.rejects(serve(dir, settings(dir)), /Existing board found/)
  const config = { ...settings(dir), DUSKBOARD_MIGRATE_OWNER: email }
  const first = await serve(dir, config)
  t.after(first.stop)
  const original = await client(first.url).plan(existing)
  assert.equal(original.hosted.status, 'complimentary')
  assert.equal(original.hosted.plan, 'team')
  assert.equal(original.hosted.readOnly, false)
  assert.equal(original.plan.tasks[0].title, 'Keep this')
  assert.equal((await client(first.url).plan(bearer)).plan.tasks[0].title, 'Keep this')
  first.stop()
  const restart = await serve(dir, config)
  t.after(restart.stop)
  const api = client(restart.url)
  const signed = await cookie(api.post('/api/login', { email, password: pass }))
  assert.deepEqual(await api.plan(signed), original)
  assert.equal((await api.post('/api/export', { password: pass }, bearer)).status, 403)
  assert.equal((await api.post('/api/export', { password: 'bad' }, signed)).status, 401)
  const exported = await api.post('/api/export', { password: pass }, signed)
  const other = await temp()
  await writeFile(join(other, 'test.db'), Buffer.from(await exported.arrayBuffer()))
  const restored = await serve(other)
  t.after(restored.stop)
  const copy = client(restored.url)
  const local = await cookie(copy.post('/api/login', { name: email, password: pass }))
  assert.deepEqual((await copy.plan(local)).plan, original.plan)
  assert.deepEqual((await copy.plan(bearer)).drift, { legacy: 1 })
  assert.equal((await copy.get('/api/plan', existing)).status, 401)
  const files = await readdir(join(dir, 'backups', 'hosted'))
  assert.equal(files.length, 2)
  assert.ok(files.some(f => f.startsWith(original.hosted.id)))
})

test('two workspaces isolate streams, sessions, tokens and repo changes, including after switching', async t => {
  const { get, post, signup, plan, agent, token, db } = await start(t)
  const a = await signup('Alice@example.org')
  const b = await signup('bob@example.org')
  const alice = (await plan(a)).hosted
  const bob = (await plan(b)).hosted
  assert.ok(alice.trialEnd > Date.now() + 6.99 * day && alice.trialEnd <= Date.now() + 7 * day)
  assert.equal((await post('/api/switch', { workspace: bob.id }, a)).status, 403)
  assert.equal((await post('/api/invite', { email: 'bob@example.org' }, a)).status, 403)
  const bearer = { authorization: 'Bearer ' + (await (await post('/api/token', {}, a)).json()).token }
  const id = createHash('sha256').update(bearer.authorization.slice(7)).digest('hex')
  assert.deepEqual(await (await post('/api/token/status', { id }, a)).json(), { current: true })
  assert.deepEqual(await (await post('/api/token/status', { id }, b)).json(), { current: false })
  assert.equal((await post('/api/token/status', { id }, bearer)).status, 403)
  await agent(a, 'create_project', { name: 'First' })
  await agent(b, 'create_project', { name: 'Second' })
  const reader = (await get('/api/events', b)).body!.pipeThrough(new TextDecoderStream()).getReader()
  t.after(() => reader.cancel())
  await reader.read()
  await agent(bearer, 'create_task', { title: 'Secret', repos: ['alice'] })
  await agent(b, 'create_task', { title: 'Other', repos: ['bob'] })
  const event = (await reader.read()).value!
  assert.match(event, /Other/)
  assert.doesNotMatch(event, /Secret/)
  assert.deepEqual((await plan(b)).drift, { bob: 1 })
  assert.deepEqual((await agent(b, 'repo_changes', { repo: 'alice' })).value.changes, [])
  assert.equal((await get('/api/plan?workspace=' + alice.id, b)).status, 409)
  assert.equal((await post('/api/switch', { workspace: alice.id }, bearer)).status, 403)
  const team = await cookie(post('/api/team', { name: 'Studio' }, a))
  const teamId = (await plan(team)).hosted.id
  assert.deepEqual(await (await post('/api/token/status', { id }, team)).json(), { current: false })
  assert.equal((await get('/api/plan', a)).status, 401)
  assert.equal((await plan(bearer)).plan.tasks[0].title, 'Secret')
  assert.equal((await post('/api/changes', {}, { ...team, 'x-duskboard-workspace': alice.id })).status, 409)
  assert.equal((await post('/api/invite', { email: 'bob@example.org' }, team)).status, 204)
  const joinTeam = { token: await token(), password }
  const member = await cookie(post('/api/activate', joinTeam))
  assert.equal((await plan(member)).hosted.id, teamId)
  assert.equal((await plan(member)).hosted.owner, false)
  assert.equal((await post('/api/export', { password }, member)).status, 403)
  assert.equal((await post('/api/billing', {}, member)).status, 403)
  assert.equal((await post('/api/invite', { email: 'c@example.org' }, member)).status, 403)
  const switched = await cookie(post('/api/switch', { workspace: bob.id }, member))
  assert.equal((await plan(switched)).plan.tasks[0].title, 'Other')
  for (let i = 0; i < 8; i++) {
    const id = db.prepare("INSERT INTO accounts(email,name,hash) VALUES (?, 'extra', 'unused')").run(i + '@example.org').lastInsertRowid
    db.prepare('INSERT INTO members VALUES (?,?)').run(id, teamId)
  }
  assert.equal((await post('/api/invite', { email: 'full@example.org' }, team)).status, 409)
  db.prepare('UPDATE workspaces SET trial_end=0 WHERE id=?').run(alice.id)
  for (const tool of ['create_task', 'update_task', 'mark_synced', 'rename_repo'])
    assert.equal((await post('/agent', { tool }, bearer)).status, 402)
  assert.equal((await post('/api/planning-edits', {}, bearer)).status, 402)
  // A copy's sync record changes nothing on the board, so it still goes in.
  assert.equal((await post('/api/synced', { clones: [{ id: 'copy-of-a-repo', version: null }] }, bearer)).status, 204)
  assert.ok((await agent(bearer, 'list_tasks')).value)
  const expired = await cookie(post('/api/switch', { workspace: alice.id }, team))
  assert.equal((await post('/api/changes', {}, expired)).status, 402)
  assert.equal((await post('/api/export', { password }, expired)).status, 200)
  await post('/api/forgot', { email: 'alice@example.org' })
  await cookie(post('/api/activate', { token: await token(), password: 'new long password' }))
  assert.equal((await get('/api/plan', bearer)).status, 401)
  assert.equal((await get('/api/plan', expired)).status, 401)
})

test('an OAuth grant opens one workspace at /mcp, refuses changes while read-only and ends with a new password', async t => {
  const { get, post, signup, plan, token, db } = await start(t)
  const a = await signup('alice@example.org')
  const b = await signup('bob@example.org')
  const alice = (await plan(a)).hosted
  const bob = (await plan(b)).hosted
  // Hosted servers name their configured address, whatever the request's host.
  assert.equal((await (await get('/.well-known/oauth-protected-resource/mcp')).json()).resource, 'https://test.example.org/mcp')
  const redirect = 'https://claude.ai/api/mcp/auth_callback'
  const app = await (await post('/oauth/register', { client_name: 'Claude', redirect_uris: [redirect], token_endpoint_auth_method: 'none' })).json()
  const verifier = 'v'.repeat(64)
  const query = '?' + new URLSearchParams({ response_type: 'code', client_id: app.client_id, redirect_uri: redirect,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    resource: 'https://test.example.org/mcp', state: 's' })
  assert.deepEqual(await (await post('/api/oauth/request', { query }, a)).json(), { client: 'Claude', redirect: 'claude.ai',
    account: 'alice@example.org', workspace: alice.id, workspaces: [{ id: alice.id, name: 'Personal' }] })
  assert.equal((await post('/api/oauth/approve', { query, workspace: bob.id }, a)).status, 403)
  const code = new URL((await (await post('/api/oauth/approve', { query }, a)).json()).redirect).searchParams.get('code')
  // Token requests may also come as JSON.
  const tokens = await (await post('/oauth/token', { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: app.client_id })).json()
  const call = async (name: string, args = {}) => {
    const response = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'duskboard_web_' + name, arguments: args } },
      { authorization: 'Bearer ' + tokens.access_token, accept: 'application/json, text/event-stream' })
    return response.status === 200 ? (await response.json()).result : response.status
  }
  assert.equal((await call('create_project', { name: 'From Claude' })).isError, undefined)
  const names = async (user: object) => (await plan(user)).plan.projects.map((p: { name: string }) => p.name)
  assert.ok((await names(a)).includes('From Claude'))
  assert.ok(!(await names(b)).includes('From Claude'))
  db.prepare('UPDATE workspaces SET trial_end=0 WHERE id=?').run(alice.id)
  const refused = await call('create_task', { title: 'Too late' })
  assert.equal(refused.isError, true)
  assert.match(refused.content[0].text, /read-only/)
  assert.equal((await call('list_tasks')).isError, undefined)
  await post('/api/forgot', { email: 'alice@example.org' })
  await cookie(post('/api/activate', { token: await token(), password: 'new long password' }))
  assert.equal(await call('list_tasks'), 401)
})

test('Stripe verifies signatures, checks the price and current status, and enforces a fixed grace period', async t => {
  const { db, signup, plan } = await start(t)
  const { id } = (await plan(await signup('payer@example.org'))).hosted
  const env = { STRIPE_SECRET_KEY: 'sk_test', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_PERSONAL_PRICE: 'price_p', STRIPE_TEAM_PRICE: 'price_t' }
  const stripe = new Stripe(env.STRIPE_SECRET_KEY)
  const sub = { id: 'sub', created: 1000, status: 'past_due', metadata: { workspace: id }, customer: 'cus', items: { data: [{ price: { id: 'price_p' } }] } }
  const fake = { webhooks: stripe.webhooks, subscriptions: { retrieve: async () => sub },
    customers: { create: async () => ({ id: 'cus' }) },
    checkout: { sessions: { create: async (data: { managed_payments: { enabled: boolean } }) => {
      assert.equal(data.managed_payments.enabled, true)
      return { id: 'cs_test' }
    } } } }
  const payments = billing(db, 'https://example.org', env, fake)
  const workspace = () => db.prepare('SELECT * FROM workspaces WHERE id=?').get(id)!
  await payments.checkout(workspace(), 'payer@example.org')
  const payload = JSON.stringify({ type: 'customer.subscription.updated', data: { object: sub } })
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET })
  await assert.rejects(payments.webhook(payload, 'wrong'), /signature/)
  await payments.webhook(payload, signature)
  assert.equal(writable(workspace()), true)
  assert.equal(writable(workspace(), Date.now() + 4 * day), false)
  sub.status = 'active'
  await payments.webhook(payload, signature)
  assert.equal(writable(workspace(), Date.now() + 4 * day), true)
  sub.items.data[0].price.id = 'wrong_price'
  await payments.webhook(payload, signature)
  assert.equal(writable(workspace()), false)
})

test('daily snapshots go to private storage only once, even across repeated runs', async () => {
  const dir = await temp()
  const uploaded: string[] = []
  const env = { ...settings(dir), R2_BUCKET: 'private', R2_ENDPOINT: 'https://example.org', R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test' }
  const s3 = { send: async ({ input }: { input: { Key: string; Body: AsyncIterable<Buffer> } }) => {
    const bytes = []
    for await (const chunk of input.Body) bytes.push(chunk)
    assert.ok(Buffer.concat(bytes).toString('ascii', 0, 15).startsWith('SQLite format 3'))
    uploaded.push(input.Key)
  } }
  const host = openHosted(env.DUSKBOARD_WORKSPACES, join(dir, 'none.db'), { env, s3 })
  try {
    await host.maintenance()
    await host.maintenance()
    assert.equal(uploaded.length, 1)
    assert.match(uploaded[0], /^duskboard\/accounts-/)
  } finally { host.close() }
})

test("a team keeps repos' planning files out of Git unless its owner chooses otherwise; a personal board tracks them", async t => {
  const { get, post, signup, plan, agent, token } = await start(t)
  const a = await signup('alice@example.org')
  const b = await signup('bob@example.org')
  const json = (response: Promise<Response>) => response.then(r => r.json())
  assert.equal((await plan(a)).planningFiles, 'tracked')
  const team = await cookie(post('/api/team', { name: 'Studio' }, a))
  assert.equal((await plan(team)).planningFiles, 'local')
  assert.equal((await json(get('/up', team))).planningFiles, 'local')
  const ai = { authorization: 'Bearer ' + (await json(post('/api/token', {}, team))).token }
  assert.equal((await agent(ai, 'list_tasks')).value.planningFiles, 'local')
  assert.equal((await post('/api/planning-files', { planningFiles: 'tracked' }, ai)).status, 403)
  assert.equal((await post('/api/invite', { email: 'bob@example.org' }, team)).status, 204)
  const member = await cookie(post('/api/activate', { token: await token(), password }))
  assert.equal((await post('/api/planning-files', { planningFiles: 'tracked' }, member)).status, 403)
  // Each workspace keeps its own: Bob's personal board tracks them while the team's stay local.
  assert.equal((await plan(b)).planningFiles, 'tracked')
  assert.equal((await plan(member)).planningFiles, 'local')
  assert.deepEqual(await json(post('/api/planning-files', { planningFiles: 'tracked' }, team)), { planningFiles: 'tracked' })
  assert.deepEqual(await json(get('/api/planning-files', member)), { planningFiles: 'tracked' })
})
