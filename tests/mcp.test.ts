import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { serve } from './serve'

async function start(t: { after: (fn: () => void) => void }) {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-mcp-'))
  const server = await serve(dir)
  t.after(server.stop)
  const { url, cli } = server
  const post = (path: string, body: unknown, headers = {}) => fetch(url + path,
    { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const form = (path: string, fields: Record<string, string>) => fetch(url + path,
    { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) })
  const password = cli('add-user', 'tester')
  const login = await post('/api/login', { name: 'tester', password })
  const cookie = { cookie: login.headers.get('set-cookie')!.split(';')[0] }
  return { url, cli, post, form, cookie }
}

// An MCP client's side of OAuth, as an app like Claude keeps it. The person's part (the page) is done by the test.
class Provider implements OAuthClientProvider {
  info?: OAuthClientInformationMixed
  saved?: OAuthTokens
  verifier = ''
  authorization?: URL
  redirectUrl = 'http://127.0.0.1:9/callback'
  clientMetadata = { client_name: 'Test app', redirect_uris: [this.redirectUrl], grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'], token_endpoint_auth_method: 'none' }
  state() { return 'state-123' }
  clientInformation() { return this.info }
  saveClientInformation(info: OAuthClientInformationMixed) { this.info = info }
  tokens() { return this.saved }
  saveTokens(tokens: OAuthTokens) { this.saved = tokens }
  redirectToAuthorization(url: URL) { this.authorization = url }
  saveCodeVerifier(verifier: string) { this.verifier = verifier }
  codeVerifier() { return this.verifier }
}

async function connect(url: string, options: ConstructorParameters<typeof StreamableHTTPClientTransport>[1]) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp'), options))
  return client
}
const text = (result: Awaited<ReturnType<Client['callTool']>>) => JSON.parse((result.content as { text: string }[])[0].text)

test('/mcp serves the board tools to an AI token, each tool says whether it reads or overwrites', async t => {
  const { url, cli, post } = await start(t)

  // Without a token, an app learns where to sign in.
  const anonymous = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { accept: 'application/json, text/event-stream' })
  assert.equal(anonymous.status, 401)
  assert.equal(anonymous.headers.get('www-authenticate'), `Bearer resource_metadata="${url}/.well-known/oauth-protected-resource/mcp"`)
  const wrong = await post('/mcp', {}, { authorization: 'Bearer nope' })
  assert.match(wrong.headers.get('www-authenticate')!, /error="invalid_token"/)
  // A signed-in browser's cookie is not a way in.
  assert.equal((await post('/mcp', {}, { cookie: 'duskboard=anything' })).status, 401)
  assert.equal((await fetch(url + '/mcp')).status, 405)
  const resource = await (await fetch(url + '/.well-known/oauth-protected-resource/mcp')).json()
  assert.deepEqual(resource.authorization_servers, [url])
  assert.equal(resource.resource, url + '/mcp')
  const server = await (await fetch(url + '/.well-known/oauth-authorization-server')).json()
  assert.equal(server.issuer, url)
  assert.deepEqual(server.code_challenge_methods_supported, ['S256'])

  const client = await connect(url, { requestInit: { headers: { authorization: 'Bearer ' + cli('add-token', 'tester') } } })
  t.after(() => client.close())
  assert.match(client.getInstructions()!, /duskboard:start/)
  assert.match(client.getInstructions()!, /duskboard_web_repo_changes/)
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['create_profile', 'create_project', 'create_task', 'delete_task', 'list_tasks',
    'mark_synced', 'rename_repo', 'repo_changes', 'update_project', 'update_task'].map(name => 'duskboard_web_' + name))
  for (const tool of tools) {
    assert.ok(tool.title, tool.name)
    assert.equal(typeof tool.annotations?.readOnlyHint, 'boolean', tool.name)
    if (!tool.annotations!.readOnlyHint) assert.equal(typeof tool.annotations!.destructiveHint, 'boolean', tool.name)
  }
  assert.deepEqual(tools.filter(tool => tool.annotations!.readOnlyHint).map(tool => tool.name).sort(), ['duskboard_web_list_tasks', 'duskboard_web_repo_changes'])
  assert.equal(tools.find(tool => tool.name === 'duskboard_web_delete_task')!.annotations!.destructiveHint, true)
  // Making a profile only adds; moving a project changes what the user arranged.
  assert.equal(tools.find(tool => tool.name === 'duskboard_web_create_profile')!.annotations!.destructiveHint, false)
  const update = tools.find(tool => tool.name === 'duskboard_web_update_project')!
  assert.equal(update.annotations!.destructiveHint, true)
  assert.ok('profile' in update.inputSchema.properties!)

  await client.callTool({ name: 'duskboard_web_create_project', arguments: { name: 'Remote' } })
  const created = text(await client.callTool({ name: 'duskboard_web_create_task', arguments: { title: 'From the phone', repos: ['github.com/o/r'] } }))
  assert.equal(created.task.title, 'From the phone')
  const listed = text(await client.callTool({ name: 'duskboard_web_list_tasks', arguments: {} }))
  assert.deepEqual(listed.tasks.map((task: { title: string }) => task.title), ['From the phone'])
  assert.equal(listed.repositories, undefined)
  const failed = await client.callTool({ name: 'duskboard_web_update_task', arguments: { id: 'missing', title: 'x' } })
  assert.equal(failed.isError, true)

  // A new profile, with its Inbox, and a project moved into it with its tasks.
  const profile = text(await client.callTool({ name: 'duskboard_web_create_profile', arguments: { name: 'Personal' } }))
  assert.deepEqual([profile.profile.name, profile.project.name, profile.project.profile], ['Personal', 'Inbox', 'Personal'])
  await client.callTool({ name: 'duskboard_web_create_task', arguments: { title: 'Remote work', project: 'Remote' } })
  const moved = text(await client.callTool({ name: 'duskboard_web_update_project', arguments: { project: 'Remote', profile: 'Personal' } }))
  assert.equal(moved.project.profile, 'Personal')
  const after = text(await client.callTool({ name: 'duskboard_web_list_tasks', arguments: { project: moved.project.id } }))
  assert.deepEqual(after.projects.filter((p: { profile: string }) => p.profile === 'Personal').map((p: { name: string }) => p.name), ['Remote', 'Inbox'])
  assert.deepEqual(after.tasks.map((task: { title: string }) => task.title), ['Remote work'])
  const taken = await client.callTool({ name: 'duskboard_web_create_profile', arguments: { name: 'personal' } })
  assert.equal(taken.isError, true)
  assert.match((taken.content as { text: string }[])[0].text, /already a profile named/)
  // The desktop app's route answers as before.
  assert.equal((await (await post('/agent', { tool: 'list_tasks' }, { authorization: 'Bearer ' + cli('add-token', 'tester') })).json()).value.tasks.length, 2)
  // A token made for a profile by its name puts new tasks there, as one made with its id does.
  const forProfile = async (profile: string) => (await (await post('/agent', { tool: 'create_task', args: { title: 'For ' + profile } },
    { authorization: 'Bearer ' + cli('add-token', 'tester', profile) })).json()).value.task.project
  assert.equal(await forProfile('Personal'), moved.project.id)
  assert.equal(await forProfile(profile.profile.id), moved.project.id)
})

test('apps sign in with OAuth: registration, the page asking the person, PKCE, refresh and revocation', async t => {
  const { url, cli, post, form, cookie } = await start(t)
  const provider = new Provider()

  // The first connection registers the app and sends the person to the board's page.
  await assert.rejects(connect(url, { authProvider: provider }), UnauthorizedError)
  const authorization = provider.authorization!
  assert.equal(authorization.origin + authorization.pathname, url + '/oauth/authorize')
  assert.equal(authorization.searchParams.get('resource'), url + '/mcp')
  const page = await fetch(authorization, { redirect: 'manual' })
  assert.equal(page.status, 200)
  assert.match(await page.text(), /duskboard-server/)
  const query = authorization.search

  // Only the person signed in on the board can answer, never an AI token.
  assert.equal((await post('/api/oauth/request', { query })).status, 401)
  const bearer = { authorization: 'Bearer ' + cli('add-token', 'tester') }
  assert.equal((await post('/api/oauth/approve', { query }, bearer)).status, 403)
  assert.deepEqual(await (await post('/api/oauth/request', { query }, cookie)).json(),
    { client: 'Test app', redirect: '127.0.0.1:9', account: 'tester' })
  const denied = new URL((await (await post('/api/oauth/deny', { query })).json()).redirect)
  assert.equal(denied.searchParams.get('error'), 'access_denied')
  assert.equal(denied.searchParams.get('state'), 'state-123')

  // Requests the page must not send back to the app, and ones it must.
  const bad = new URL(authorization)
  bad.searchParams.set('redirect_uri', 'https://elsewhere.example/callback')
  assert.equal((await fetch(bad, { redirect: 'manual' })).status, 400)
  bad.searchParams.set('client_id', 'unknown')
  assert.equal((await fetch(bad, { redirect: 'manual' })).status, 400)
  const plain = new URL(authorization)
  plain.searchParams.delete('code_challenge')
  const back = await fetch(plain, { redirect: 'manual' })
  assert.equal(back.status, 302)
  assert.equal(new URL(back.headers.get('location')!).searchParams.get('error'), 'invalid_request')
  const foreign = new URL(authorization)
  foreign.searchParams.set('resource', 'https://other.example/mcp')
  assert.equal(new URL((await fetch(foreign, { redirect: 'manual' })).headers.get('location')!).searchParams.get('error'), 'invalid_target')

  // A wrong verifier spends the code.
  const approve = async () => new URL((await (await post('/api/oauth/approve', { query }, cookie)).json()).redirect)
  const spent = (await approve()).searchParams.get('code')!
  const exchange = (code: string, verifier: string) => form('/oauth/token', { grant_type: 'authorization_code', code,
    code_verifier: verifier, client_id: provider.info!.client_id, redirect_uri: provider.redirectUrl })
  assert.equal((await exchange(spent, 'x'.repeat(43))).status, 400)
  assert.equal((await exchange(spent, provider.verifier)).status, 400)

  // Allowing sends the code back with the state, and the app finishes signing in.
  const allowed = await approve()
  assert.equal(allowed.searchParams.get('state'), 'state-123')
  assert.equal(allowed.searchParams.get('iss'), url)
  const transport = new StreamableHTTPClientTransport(new URL(url + '/mcp'), { authProvider: provider })
  await transport.finishAuth(allowed.searchParams.get('code')!)
  const client = await connect(url, { authProvider: provider })
  t.after(() => client.close())
  await client.callTool({ name: 'duskboard_web_create_project', arguments: { name: 'Remote' } })
  assert.equal(text(await client.callTool({ name: 'duskboard_web_create_task', arguments: { title: 'Signed in' } })).task.title, 'Signed in')
  // The code works once. Used again, it revokes what it gave.
  const first = provider.saved!
  assert.equal((await exchange(allowed.searchParams.get('code')!, provider.verifier)).status, 400)
  const mcp = (token: string) => post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    { authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream' })
  assert.equal((await mcp(first.access_token)).status, 401)
  assert.equal((await form('/oauth/token', { grant_type: 'refresh_token', refresh_token: first.refresh_token!, client_id: provider.info!.client_id })).status, 400)
  // The token opens /mcp, not the board's own API.
  assert.equal((await fetch(url + '/api/plan', { headers: { authorization: 'Bearer ' + first.access_token } })).status, 401)

  // Refresh tokens rotate: the old pair stops working.
  const signIn = async () => {
    const code = (await approve()).searchParams.get('code')!
    return (await exchange(code, provider.verifier)).json()
  }
  const tokens = await signIn()
  assert.equal(tokens.token_type, 'Bearer')
  assert.equal(tokens.expires_in, 3600)
  assert.equal((await mcp(tokens.access_token)).status, 200)
  const refresh = (token: string) => form('/oauth/token', { grant_type: 'refresh_token', refresh_token: token, client_id: provider.info!.client_id })
  const next = await (await refresh(tokens.refresh_token)).json()
  assert.ok(next.access_token)
  assert.equal((await refresh(tokens.refresh_token)).status, 400)
  assert.equal((await mcp(tokens.access_token)).status, 401)
  assert.equal((await mcp(next.access_token)).status, 200)

  // The app can disconnect itself, and a new password disconnects every app.
  await form('/oauth/revoke', { token: next.refresh_token, client_id: provider.info!.client_id })
  assert.equal((await mcp(next.access_token)).status, 401)
  const last = await signIn()
  assert.equal((await mcp(last.access_token)).status, 200)
  cli('add-user', 'tester')
  assert.equal((await mcp(last.access_token)).status, 401)
})

test('registration accepts HTTPS, loopback and app redirects only, and confidential apps prove their secret', async t => {
  const { url, post, form, cookie } = await start(t)
  const register = (body: object) => post('/oauth/register', body)
  for (const redirect of ['http://example.org/cb', 'javascript:alert(1)//', 'data:text/html,hi', 'https://example.org/cb#x'])
    assert.equal((await register({ redirect_uris: [redirect] })).status, 400, redirect)
  assert.equal((await register({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], grant_types: ['implicit'] })).status, 400)
  for (const redirect of ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:3334/callback', 'cursor://anysphere/callback'])
    assert.equal((await register({ redirect_uris: [redirect], token_endpoint_auth_method: 'none' })).status, 201, redirect)

  const app = await (await register({ client_name: 'Secret app', redirect_uris: ['https://app.example/cb'] })).json()
  assert.equal(app.token_endpoint_auth_method, 'client_secret_basic')
  assert.ok(app.client_secret)
  const verifier = 'v'.repeat(64)
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const query = '?' + new URLSearchParams({ response_type: 'code', client_id: app.client_id, redirect_uri: 'https://app.example/cb',
    code_challenge: challenge, code_challenge_method: 'S256' })
  const code = async () => new URL((await (await post('/api/oauth/approve', { query }, cookie)).json()).redirect).searchParams.get('code')!
  const basic = (secret: string) => 'Basic ' + Buffer.from(app.client_id + ':' + secret).toString('base64')
  const exchange = async (authorization: string) => fetch(url + '/oauth/token', { method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: await code(), code_verifier: verifier }) })
  const refused = await exchange(basic('wrong'))
  assert.equal(refused.status, 401)
  assert.equal((await refused.json()).error, 'invalid_client')
  assert.equal((await exchange(basic(app.client_secret))).status, 200)
  // Without its secret, a confidential app can't use the code either.
  assert.equal((await form('/oauth/token', { grant_type: 'authorization_code', code: await code(), code_verifier: verifier, client_id: app.client_id })).status, 401)
})
