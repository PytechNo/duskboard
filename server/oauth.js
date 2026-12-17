// OAuth 2.1 for the /mcp endpoint, so Claude and other AI apps connect by signing in instead of pasting a token.
// The server is both the resource (/mcp) and its own authorization server:
//   /.well-known/oauth-protected-resource      where to sign in for /mcp (RFC 9728)
//   /.well-known/oauth-authorization-server    the endpoints below (RFC 8414)
//   POST /oauth/register                       apps register themselves (RFC 7591)
//   GET  /oauth/authorize                      the board's own page asks the signed-in person (server/index.js)
//   POST /oauth/token                          codes, with PKCE, and refresh tokens become access tokens
//   POST /oauth/revoke                         an app disconnects (RFC 7009)
// Access tokens open /mcp only. Everything is stored hashed beside the accounts: in the board's file when self-hosted,
// in accounts.db when hosted, where each grant names its workspace as a session does.
import { createHash, timingSafeEqual } from 'node:crypto'
import { fail, rateLimit, secret, sha, visitor } from './auth.js'

const hour = 3600e3
const accessLife = hour
const refreshLife = 90 * 24 * hour
const codeLife = 5 * 60e3
const scope = 'board'
const blockedSchemes = ['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:', 'ws:', 'wss:', 'ftp:']
const loopback = host => ['localhost', '127.0.0.1', '[::1]'].includes(host)
const oauthError = (status, error, description) => Object.assign(fail(status, description), { oauth: error })
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

// The address apps use. Hosted servers set it; a self-hosted one may, or it comes from the request, as its proxy forwards it.
export function originOf(req, configured) {
  if (configured) return configured
  const host = req.headers['x-forwarded-host']?.split(',')[0].trim() || req.headers.host
  if (!host || !/^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i.test(host)) throw fail(400, 'Bad host.')
  const forwarded = req.headers['x-forwarded-proto']?.split(',')[0].trim()
  return (['http', 'https'].includes(forwarded) ? forwarded : req.socket.encrypted ? 'https' : 'http') + '://' + host.toLowerCase()
}

export function redirectAllowed(value) {
  let url
  try { url = new URL(value) } catch { return false }
  if (url.hash || value.length > 2000) return false
  if (url.protocol === 'https:') return true
  if (url.protocol === 'http:') return loopback(url.hostname)
  // Desktop apps return to their own scheme (RFC 8252). Never one that runs code or reads files.
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !blockedSchemes.includes(url.protocol)
}

// The redirect a request names, which must be one the app registered. A loopback one may use any port (RFC 8252).
function matchRedirect(registered, asked) {
  if (asked === undefined) return registered.length === 1 ? registered[0] : undefined
  if (registered.includes(asked)) return asked
  let url
  try { url = new URL(asked) } catch { return }
  if (url.protocol !== 'http:' || !loopback(url.hostname)) return
  return registered.find(r => {
    const known = new URL(r)
    return known.protocol === 'http:' && known.hostname === url.hostname && known.pathname === url.pathname && known.search === url.search
  }) && asked
}

// membership(user, workspace), when hosted, gives the workspace a grant opens, or nothing once the person left it.
export function oauth(db, { hosted, membership, configuredOrigin } = {}) {
  const workspace = hosted ? ', workspace TEXT NOT NULL, FOREIGN KEY(user, workspace) REFERENCES members ON DELETE CASCADE' : ', workspace TEXT'
  db.exec(`CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, secret TEXT, name TEXT NOT NULL,
      redirects TEXT NOT NULL, method TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER);
    CREATE TABLE IF NOT EXISTS oauth_codes (id TEXT PRIMARY KEY, client TEXT NOT NULL REFERENCES oauth_clients ON DELETE CASCADE,
      user INTEGER NOT NULL, redirect TEXT NOT NULL, challenge TEXT NOT NULL, resource TEXT, grant_id TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL${workspace});
    CREATE TABLE IF NOT EXISTS oauth_tokens (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('access','refresh')),
      grant_id TEXT NOT NULL, client TEXT NOT NULL REFERENCES oauth_clients ON DELETE CASCADE, user INTEGER NOT NULL,
      resource TEXT, expires INTEGER NOT NULL${workspace});
    CREATE INDEX IF NOT EXISTS oauth_tokens_grant ON oauth_tokens (grant_id);`)
  const registrations = rateLimit(100)
  const origin = req => originOf(req, configuredOrigin)
  const resourceOf = base => base + '/mcp'

  function metadata(req) {
    const base = origin(req)
    return {
      resource: { resource: resourceOf(base), authorization_servers: [base], scopes_supported: [scope],
        bearer_methods_supported: ['header'], resource_name: 'Duskboard' },
      server: { issuer: base, authorization_endpoint: base + '/oauth/authorize', token_endpoint: base + '/oauth/token',
        registration_endpoint: base + '/oauth/register', revocation_endpoint: base + '/oauth/revoke',
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'], scopes_supported: [scope],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        authorization_response_iss_parameter_supported: true },
    }
  }

  function register(body) {
    const { redirect_uris: redirects, client_name: name, token_endpoint_auth_method: method = 'client_secret_basic',
      grant_types: grants, response_types: responses } = body
    if (!Array.isArray(redirects) || !redirects.length || redirects.length > 10 || !redirects.every(r => typeof r === 'string' && redirectAllowed(r)))
      throw oauthError(400, 'invalid_redirect_uri', 'Give one to ten redirect URIs: HTTPS, a loopback address over HTTP, or an app scheme.')
    if (!['none', 'client_secret_post', 'client_secret_basic'].includes(method))
      throw oauthError(400, 'invalid_client_metadata', 'Unsupported token_endpoint_auth_method.')
    if (grants !== undefined && (!Array.isArray(grants) || !grants.includes('authorization_code') || grants.some(g => !['authorization_code', 'refresh_token'].includes(g))))
      throw oauthError(400, 'invalid_client_metadata', 'Only authorization_code and refresh_token grants are supported.')
    if (responses !== undefined && (!Array.isArray(responses) || responses.some(r => r !== 'code')))
      throw oauthError(400, 'invalid_client_metadata', 'Only the code response type is supported.')
    const label = typeof name === 'string' && name.trim() ? name.trim().slice(0, 100) : 'An AI app'
    const id = secret()
    const clientSecret = method === 'none' ? undefined : secret()
    const now = Date.now()
    db.prepare('INSERT INTO oauth_clients (id, secret, name, redirects, method, created) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, clientSecret ? sha(clientSecret) : null, label, JSON.stringify(redirects), method, now)
    return { client_id: id, ...(clientSecret && { client_secret: clientSecret, client_secret_expires_at: 0 }),
      client_id_issued_at: Math.floor(now / 1000), client_name: label, redirect_uris: redirects,
      token_endpoint_auth_method: method, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }
  }

  const clientById = id => {
    const row = typeof id === 'string' && db.prepare('SELECT * FROM oauth_clients WHERE id = ?').get(id)
    return row ? { ...row, redirects: JSON.parse(row.redirects) } : undefined
  }

  // An authorization request, checked before the page asks the person and again when they allow it.
  // Without a known app and redirect there is nowhere safe to send an error: the page shows it. Other errors go back to the app.
  function check(search, req) {
    const params = new URLSearchParams(search)
    const one = name => params.getAll(name).length > 1 ? null : params.get(name) ?? undefined
    const client = clientById(one('client_id'))
    if (!client) return { problem: 'This app is not registered with Duskboard. Connect it again from the app.' }
    const redirect = one('redirect_uri') === null ? undefined : matchRedirect(client.redirects, one('redirect_uri'))
    if (!redirect) return { problem: 'This app asked to return to an address it did not register. Connect it again from the app.' }
    const state = one('state')
    const back = (error, description) => {
      const url = new URL(redirect)
      url.searchParams.set('error', error)
      url.searchParams.set('error_description', description)
      if (typeof state === 'string') url.searchParams.set('state', state)
      url.searchParams.set('iss', origin(req))
      return { redirectTo: url.href }
    }
    if (one('response_type') !== 'code') return back('unsupported_response_type', 'Only the code response type is supported.')
    const challenge = one('code_challenge')
    if (one('code_challenge_method') !== 'S256' || typeof challenge !== 'string' || !/^[\w-]{43,128}$/.test(challenge))
      return back('invalid_request', 'PKCE with S256 is required.')
    if (state === null || state?.length > 2000) return back('invalid_request', 'Bad state.')
    const resource = one('resource')
    const own = resourceOf(origin(req))
    if (resource === null || resource !== undefined && ![own, own + '/', origin(req), origin(req) + '/'].includes(resource))
      return back('invalid_target', 'This server only grants access to ' + own + '.')
    return { client, redirect, state, challenge, resource: resource && own }
  }

  // What the page shows the signed-in person before they allow the app.
  function details(search, req) {
    const request = check(search, req)
    if (!request.client) throw fail(400, request.problem ?? 'This request is not valid. Connect again from the app.')
    return { client: request.client.name, redirect: new URL(request.redirect).host || request.redirect }
  }

  function approve(search, req, user, workspaceId) {
    const request = check(search, req)
    if (!request.client) throw fail(400, request.problem ?? 'This request is not valid. Connect again from the app.')
    if (hosted && !membership(user.user, workspaceId)) throw fail(403, 'Workspace unavailable.')
    const code = secret()
    db.prepare(`INSERT INTO oauth_codes (id, client, user, redirect, challenge, resource, grant_id, expires, workspace)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(sha(code), request.client.id, user.user, request.redirect, request.challenge,
      request.resource ?? null, secret(), Date.now() + codeLife, hosted ? workspaceId : null)
    const url = new URL(request.redirect)
    url.searchParams.set('code', code)
    if (request.state !== undefined) url.searchParams.set('state', request.state)
    url.searchParams.set('iss', origin(req))
    return { redirect: url.href }
  }

  function deny(search, req) {
    const request = check(search, req)
    if (request.redirectTo) return { redirect: request.redirectTo }
    if (!request.client) throw fail(400, request.problem)
    const url = new URL(request.redirect)
    url.searchParams.set('error', 'access_denied')
    url.searchParams.set('error_description', 'The person declined.')
    if (request.state !== undefined) url.searchParams.set('state', request.state)
    url.searchParams.set('iss', origin(req))
    return { redirect: url.href }
  }

  // The app, from Basic authentication or the form. A public app (none) proves itself with PKCE instead of a secret.
  function authenticate(req, form) {
    let id = form.get('client_id') ?? undefined
    let given = form.get('client_secret') ?? undefined
    const basic = req.headers.authorization?.match(/^Basic (\S+)$/i)?.[1]
    if (basic) {
      const [user, ...rest] = Buffer.from(basic, 'base64').toString('utf8').split(':')
      try { id = decodeURIComponent(user); given = decodeURIComponent(rest.join(':')) } catch { throw oauthError(401, 'invalid_client', 'Bad client credentials.') }
    }
    const client = clientById(id)
    if (!client) throw oauthError(401, 'invalid_client', 'Unknown client.')
    if (client.method !== 'none' && !(given && client.secret && same(sha(given), client.secret)))
      throw oauthError(401, 'invalid_client', 'Bad client credentials.')
    return client
  }

  function issue(grant, client, user, workspaceId, resource) {
    const access = secret()
    const refresh = secret()
    const now = Date.now()
    const add = db.prepare('INSERT INTO oauth_tokens (id, kind, grant_id, client, user, resource, expires, workspace) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    add.run(sha(access), 'access', grant, client.id, user, resource, now + accessLife, workspaceId)
    add.run(sha(refresh), 'refresh', grant, client.id, user, resource, now + refreshLife, workspaceId)
    db.prepare('UPDATE oauth_clients SET used = ? WHERE id = ?').run(now, client.id)
    return { access_token: access, token_type: 'Bearer', expires_in: accessLife / 1000, refresh_token: refresh, scope }
  }

  function token(req, form) {
    const client = authenticate(req, form)
    const kind = form.get('grant_type')
    const resource = form.get('resource')
    const own = resourceOf(origin(req))
    if (resource && ![own, own + '/', origin(req), origin(req) + '/'].includes(resource))
      throw oauthError(400, 'invalid_target', 'This server only grants access to ' + own + '.')
    db.exec('BEGIN IMMEDIATE')
    // Once a code is presented it is spent, and a reused one revokes what it gave, even when this request fails.
    let spent = false
    try {
      let out
      if (kind === 'authorization_code') {
        const code = db.prepare('SELECT * FROM oauth_codes WHERE id = ?').get(sha(form.get('code') ?? ''))
        if (!code || code.client !== client.id) throw oauthError(400, 'invalid_grant', 'Unknown code.')
        spent = true
        // A code used twice was probably stolen: what it gave the first time stops working too.
        if (code.used || code.expires <= Date.now()) {
          db.prepare('DELETE FROM oauth_tokens WHERE grant_id = ?').run(code.grant_id)
          throw oauthError(400, 'invalid_grant', 'This code has expired or was already used.')
        }
        db.prepare('UPDATE oauth_codes SET used = 1 WHERE id = ?').run(code.id)
        if (form.has('redirect_uri') && form.get('redirect_uri') !== code.redirect) throw oauthError(400, 'invalid_grant', 'Wrong redirect_uri.')
        const verifier = form.get('code_verifier') ?? ''
        if (!/^[\w.~-]{43,128}$/.test(verifier) || !same(createHash('sha256').update(verifier).digest('base64url'), code.challenge))
          throw oauthError(400, 'invalid_grant', 'Wrong code_verifier.')
        if (hosted && !membership(code.user, code.workspace)) throw oauthError(400, 'invalid_grant', 'Workspace unavailable.')
        out = issue(code.grant_id, client, code.user, code.workspace, code.resource)
      } else if (kind === 'refresh_token') {
        const old = db.prepare("SELECT * FROM oauth_tokens WHERE id = ? AND kind = 'refresh'").get(sha(form.get('refresh_token') ?? ''))
        if (!old || old.client !== client.id || old.expires <= Date.now()) throw oauthError(400, 'invalid_grant', 'Unknown or expired refresh token.')
        // Each refresh token works once. The new pair replaces everything the grant had.
        db.prepare('DELETE FROM oauth_tokens WHERE grant_id = ?').run(old.grant_id)
        if (hosted && !membership(old.user, old.workspace)) throw oauthError(400, 'invalid_grant', 'Workspace unavailable.')
        out = issue(old.grant_id, client, old.user, old.workspace, old.resource)
      } else throw oauthError(400, 'unsupported_grant_type', 'Use authorization_code or refresh_token.')
      db.exec('COMMIT')
      return out
    } catch (error) {
      db.exec(spent ? 'COMMIT' : 'ROLLBACK')
      throw error
    }
  }

  function revoke(req, form) {
    const client = authenticate(req, form)
    const found = db.prepare('SELECT grant_id, client FROM oauth_tokens WHERE id = ?').get(sha(form.get('token') ?? ''))
    if (found?.client === client.id) db.prepare('DELETE FROM oauth_tokens WHERE grant_id = ?').run(found.grant_id)
  }

  // The person an access token acts for, as auth.who gives it, or why not.
  function who(bearer) {
    const record = db.prepare("SELECT * FROM oauth_tokens WHERE id = ? AND kind = 'access'").get(sha(bearer))
    if (!record || record.expires <= Date.now()) return
    const user = { user: record.user, profile: undefined, session: undefined, oauth: record.client }
    if (hosted) {
      user.workspace = membership(record.user, record.workspace)
      if (!user.workspace) return
    }
    return user
  }

  // A new password ends every app's access, as it does AI tokens.
  const revokeUser = user => db.prepare('DELETE FROM oauth_tokens WHERE user = ?').run(user)
  function prune() {
    const now = Date.now()
    db.prepare('DELETE FROM oauth_codes WHERE expires <= ?').run(now - hour)
    db.prepare('DELETE FROM oauth_tokens WHERE expires <= ?').run(now)
    // Registrations that never connected, or whose grants all ended a while ago.
    db.prepare(`DELETE FROM oauth_clients WHERE coalesce(used, created) <= ? AND id NOT IN (SELECT client FROM oauth_tokens)`)
      .run(now - 7 * 24 * hour)
  }

  async function readText(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 65536) throw oauthError(413, 'invalid_request', 'Too large.')
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  const isJson = req => /^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')
  async function readJson(req) {
    if (!isJson(req)) throw oauthError(400, 'invalid_client_metadata', 'Send JSON.')
    let body
    try { body = JSON.parse(await readText(req)) } catch { /* below */ }
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
    throw oauthError(400, 'invalid_client_metadata', 'Send a JSON object.')
  }
  async function readForm(req) {
    if (/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] ?? '')) return new URLSearchParams(await readText(req))
    // Some clients send JSON. Accept its string fields as the same form.
    if (isJson(req)) {
      let body
      try { body = JSON.parse(await readText(req)) } catch { /* below */ }
      if (body && typeof body === 'object' && !Array.isArray(body))
        return new URLSearchParams(Object.entries(body).filter(([, v]) => typeof v === 'string'))
    }
    throw oauthError(400, 'invalid_request', 'Send the form as application/x-www-form-urlencoded.')
  }

  // The endpoints apps call, with OAuth's own error format and open CORS (no cookies are read here).
  // Returns false for any other request.
  async function handle(req, res, url) {
    const path = url.pathname
    const routes = ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-authorization-server', '/oauth/register', '/oauth/token', '/oauth/revoke']
    if (!routes.includes(path)) return false
    const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }
    const send = (status, value) => res.writeHead(status, { ...headers, 'content-type': 'application/json' }).end(JSON.stringify(value))
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { ...headers, 'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version', 'access-control-max-age': '86400' }).end()
      return true
    }
    try {
      if (path.startsWith('/.well-known/')) {
        if (req.method !== 'GET') throw oauthError(405, 'invalid_request', 'Use GET.')
        const { resource, server } = metadata(req)
        send(200, path.includes('protected-resource') ? resource : server)
      } else if (req.method !== 'POST') throw oauthError(405, 'invalid_request', 'Use POST.')
      else if (path === '/oauth/register') {
        registrations(visitor(req))
        send(201, register(await readJson(req)))
      } else if (path === '/oauth/token') send(200, token(req, await readForm(req)))
      else { revoke(req, await readForm(req)); send(200, {}) }
    } catch (error) {
      if (!error.status) console.error('OAuth request failed', error.message)
      const status = error.status ?? 500
      if (status === 401) res.setHeader('www-authenticate', 'Basic realm="Duskboard"')
      send(status, { error: error.oauth ?? (status === 429 ? 'slow_down' : status >= 500 ? 'server_error' : 'invalid_request'),
        error_description: error.status ? error.message : 'Server error.' })
    }
    return true
  }

  return { handle, metadata, details, approve, deny, check, who, revokeUser, prune, origin, resourceOf }
}
