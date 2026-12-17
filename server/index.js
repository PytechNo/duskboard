// Duskboard's server: one board for every device, live updates and the MCP tools.
//   node server/index.js                          serves on PORT (8080)
//   node server/index.js add-user <name>          creates the account, or resets its password; prints the password
//   node server/index.js add-token <name> [profile]  an MCP token for that account; prints it
// Without the command line: the first account on the sign-in page (with the setup code the server prints), and tokens
// from the desktop app's Settings.
// The database is DUSKBOARD_DB (data/duskboard.db); daily backups go in a backups folder beside it.
import http from 'node:http'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyAgent, applyDiff, blankPlan, dayKey, parsePlan } from '../src/model.ts'
import { authentication, fail, hashPassword, secret, sha } from './auth.js'
import { openWorkspace } from './workspace.js'
import { oauth } from './oauth.js'
import { handleMcp } from './mcp.js'
import { readOnlyTools } from './tools.js'

const here = path.dirname(fileURLToPath(import.meta.url))

// Only versioned, public assets. Match the raw path before URL parsing can collapse a ../ segment.
function sendMedia(req, res, pathname) {
  const match = /^\/media\/([\w.-]+\.(mp4|webp))$/.exec(pathname)
  if (!match) return res.writeHead(404).end()
  const file = path.join(here, '../site/media', match[1])
  const stat = statSync(file, { throwIfNoEntry: false })
  if (!stat?.isFile()) return res.writeHead(404).end()
  const size = stat.size
  let start = 0, end = size - 1
  res.setHeader('accept-ranges', 'bytes')
  // A single byte range, including open-ended and suffix requests. Serve the whole file for multipart requests.
  const range = /^bytes=(\d*)-(\d*)$/i.exec(req.headers.range ?? '')
  if (range) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
    if (range[1] && range[2]) end = Math.min(end, Number(range[2]))
    if (start > end) return res.writeHead(416, { 'content-range': 'bytes */' + size }).end()
    res.setHeader('content-range', `bytes ${start}-${end}/${size}`)
  }
  res.writeHead(range ? 206 : 200, {
    'content-type': match[2] === 'mp4' ? 'video/mp4' : 'image/webp',
    'content-length': end - start + 1,
    'cache-control': 'public, max-age=31536000, immutable',
  })
  if (req.method === 'HEAD' || !size) return res.end()
  const stream = createReadStream(file, { start, end })
  res.on('close', () => stream.destroy())
  stream.on('error', () => res.destroy()).pipe(res)
}

const file = process.env.DUSKBOARD_DB || path.join(here, '../data/duskboard.db')
// A mounted config survives updates on hosts that recreate the container on every deploy.
const configFile = path.join(path.dirname(file), 'hosted.json')
const config = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {}
const env = { ...config, ...process.env }
const folder = env.DUSKBOARD_WORKSPACES
if (!folder && existsSync(path.join(path.dirname(file), 'accounts.db')) && existsSync(configFile))
  throw new Error('Hosted configuration is missing DUSKBOARD_WORKSPACES.')
const [command, name, profile] = process.argv.slice(2)
if (command && folder) throw new Error('Use email sign-in and Settings for hosted accounts.')
const local = !folder && openWorkspace(file)
const hosted = folder && (await import('./hosted.js')).openHosted(path.resolve(folder), file, { env })
const db = hosted ? hosted.db : local.board.db
// A self-hosted server may also set DUSKBOARD_ORIGIN, its public address. Without it, OAuth uses the address each request came to.
const grants = hosted ? hosted.grants : oauth(db, { configuredOrigin: env.DUSKBOARD_ORIGIN && new URL(env.DUSKBOARD_ORIGIN).origin })
// The public site's address, when this server is also the site: its / shows the landing page, and the rest of it moves
// to the board's address.
const siteHost = env.DUSKBOARD_SITE && new URL(env.DUSKBOARD_SITE).host
if (siteHost && (!env.DUSKBOARD_ORIGIN || new URL(env.DUSKBOARD_ORIGIN).host === siteHost))
  throw new Error('With DUSKBOARD_SITE, set DUSKBOARD_ORIGIN to the board\'s own address, such as https://board.example.com.')
const { version } = JSON.parse(readFileSync(path.join(here, '../package.json'), 'utf8'))

if (command === 'add-user' && name) {
  const password = secret()
  db.prepare('INSERT INTO users (name, hash) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET hash = excluded.hash')
    .run(name, hashPassword(password))
  // A new password signs the account out everywhere, AI tokens included.
  const { id } = db.prepare('SELECT id FROM users WHERE name = ?').get(name)
  db.prepare('DELETE FROM sessions WHERE user = ?').run(id)
  db.prepare('DELETE FROM tokens WHERE user = ?').run(id)
  grants.revokeUser(id)
  console.log(`Password for ${name}: ${password}`)
} else if (command === 'add-token' && name) {
  const user = db.prepare('SELECT id FROM users WHERE name = ?').get(name)
  if (user) {
    const token = secret()
    db.prepare('INSERT INTO tokens VALUES (?, ?, ?)').run(sha(token), user.id, profile ?? null)
    console.log(`MCP token for ${name}: ${token}`)
  } else {
    console.error(`No account "${name}": run add-user first.`)
    process.exitCode = 1
  }
} else if (command) {
  console.error('Usage: node server/index.js [add-user <name> | add-token <name> [profile]]')
  process.exitCode = 1
}
if (command) local.close()
else serve()

const query = body => {
  if (typeof body.query !== 'string' || body.query.length > 8000) throw fail(400, 'Send the request from the app.')
  return body.query
}

async function read(req, raw) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw fail(415, 'Send JSON.')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 5e6) throw fail(413, 'Too large.')
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks)
  if (raw) return bytes
  try {
    const body = JSON.parse(bytes.toString('utf8'))
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch { /* malformed JSON */ }
  throw fail(400, 'Send JSON.')
}

// Where repos keep a board's tasks, as chosen in Settings. Until then, a team board keeps them in a file Git ignores, so
// a teammate's change never dirties everyone's checkout, and other boards keep the block in the repo's TODO.md.
const planningFiles = (board, user) => board.planningFiles() ?? (user.workspace?.plan === 'team' ? 'local' : 'tracked')

// The MCP tools, for POST /agent and /mcp. Errors go back as { error } for the AI to read.
function agent({ board, broadcast }, user, tool, args = {}) {
  if (tool === 'repo_changes') return { value: { changes: board.repoChanges(args.repo) } }
  if (tool === 'mark_synced') {
    const synced = board.markSynced(Array.isArray(args.ids) ? args.ids : [])
    if (synced) broadcast({})
    return { value: { synced } }
  }
  if (tool === 'rename_repo') try {
    const saved = board.renameRepo(String(args.from ?? ''), String(args.to ?? ''))
    broadcast({ ...saved, message: 'Repo renamed by AI' })
    return { value: { from: args.from, to: args.to, renamed: saved.plan.tasks.filter(t => t.repos.includes(args.to)).length } }
  } catch (error) { return { error: error.message } }
  let result, message
  try {
    const saved = board.update(before => {
      const out = applyAgent(before ?? blankPlan, { tool, args }, dayKey(), user.profile)
      result = out.result
      message = out.message
      return out.plan
    })
    if (saved) broadcast({ ...saved, message })
    // Tells an AI whether to add a block to a repo's TODO.md, or leave planning files to Duskboard.
    return { value: tool === 'list_tasks' ? { ...result, planningFiles: planningFiles(board, user) } : result }
  } catch (error) { return { error: error.message } }
}

function boardRoutes(workspace) {
  const { board, snapshot, broadcast } = workspace
  return {
    'GET /api/plan': (_body, user) => ({ value: { ...snapshot(user), planningFiles: planningFiles(board, user),
      ...(hosted && user.session && { hosted: hosted.summary(user) }) } }),
    'GET /api/planning-files': (_body, user) => ({ value: { planningFiles: planningFiles(board, user) } }),
    // A person's choice for the whole board, never an AI token's, and on a team, the owner's. Blocks already in tracked
    // files keep syncing.
    'POST /api/planning-files': (body, user) => {
      if (!user.session) throw fail(403, 'Sign in on the board to change where planning files go.')
      if (user.workspace?.plan === 'team' && user.workspace.owner !== user.user)
        throw fail(403, "Only the team's owner can change where planning files go.")
      if (!['local', 'tracked'].includes(body.planningFiles)) throw fail(400, "Choose 'local' or 'tracked'.")
      board.setPlanningFiles(body.planningFiles)
      return { value: { planningFiles: body.planningFiles } }
    },
    // Sync on a computer: the board version each copy of a repo now shows, or null for one with no block of this board.
    // Each copy is a hash of its computer and folder, so the server learns neither.
    'POST /api/synced': (body, user) => {
      const clones = body.clones
      const valid = clone => clone && typeof clone === 'object' && typeof clone.id === 'string' && /^[\w-]{8,64}$/.test(clone.id)
        && (clone.version === null || Number.isInteger(clone.version) && clone.version >= 0 && clone.version <= board.version()
          && Array.isArray(clone.names) && clone.names.length >= 1 && clone.names.length <= 20
          && clone.names.every(name => typeof name === 'string' && name.length >= 1 && name.length <= 200))
      if (!Array.isArray(clones) || clones.length > 500 || !clones.every(valid)) throw fail(400, 'Send each copy with its id, names and version.')
      if (board.clonesSynced(user.user, clones)) broadcast({})
      return { status: 204 }
    },
    // A diff from planDiff, merged into the stored board. Anything that would break the board is refused.
    'POST /api/changes': body => {
      const diff = body
      const saved = board.update(before => {
        try { return parsePlan(JSON.stringify(applyDiff(before ?? blankPlan, diff))) }
        catch { throw fail(400, 'That change would leave the board invalid.') }
      })
      broadcast(saved)
      return { value: saved }
    },
    'POST /api/planning-edits': (body, user) => {
      const { version, file, edits } = body
      if (!Number.isInteger(version) || !['TODO.md', 'PLAN.md', '.duskboard/TODO.md'].includes(file) || !Array.isArray(edits) || !edits.length)
        throw fail(400, 'Send a board version, planning filename and edits.')
      const saved = board.update(before => {
        if (version !== board.version()) throw fail(409, 'The board changed. Merge against the latest version.')
        try {
          return edits.reduce((plan, { id, title, status, items }) =>
            applyAgent(plan, { tool: 'update_task', args: { id, title, status, items } }, dayKey(), user.profile).plan,
          before ?? blankPlan)
        } catch (error) { throw fail(400, error.message) }
      })
      broadcast({ ...saved, message: 'Task updated from ' + file })
      return { value: { ...saved, changes: board.repoChanges() } }
    },
    // The MCP tools of the desktop app's stdio server (electron/mcp.js).
    'POST /agent': (body, user) => ({ value: agent(workspace, user, body.tool, body.args) }),
  }
}

function serve() {
  const site = path.join(here, '../site/index.html')
  // The page as built, and a short id for that build. Each open window compares its own with the one its live updates
  // bring, and loads a new page after a deploy. Both come from the file as it is now, so they always agree.
  const page = () => { const html = readFileSync(site, 'utf8'); return { html, build: sha(html).slice(0, 16) } }
  const auth = hosted ? hosted.auth : authentication(db)
  const publicRoutes = {
    ...hosted ? hosted.publicRoutes : {
      'POST /api/login': body => auth.login(body),
      'POST /api/setup': body => auth.setup(body),
    },
    // The page's Cancel: back to the app, if it is registered and named a redirect it registered.
    'POST /api/oauth/deny': (body, req) => ({ value: grants.deny(query(body), req) }),
  }
  // Only a signed-in person can check this computer's token or approve an OAuth app.
  const account = db.prepare(hosted ? 'SELECT email AS name FROM accounts WHERE id = ?' : 'SELECT name FROM users WHERE id = ?')
  const consentRoutes = {
    'POST /api/token/status': (body, user) => {
      const token = typeof body.id === 'string' && db.prepare('SELECT * FROM tokens WHERE id=?').get(body.id)
      return { value: { current: !!token && token.user === user.user && (!hosted || token.workspace === user.workspace.id) } }
    },
    'POST /api/oauth/request': (body, user, req) => ({ value: { ...grants.details(query(body), req),
      account: account.get(user.user)?.name,
      ...(hosted && { workspace: user.workspace.id, workspaces: hosted.summary(user).workspaces.map(({ id, name }) => ({ id, name })) }) } }),
    'POST /api/oauth/approve': (body, user, req) => ({ value: grants.approve(query(body), req, user,
      hosted ? typeof body.workspace === 'string' ? body.workspace : user.workspace.id : null) }),
  }
  // An app's sign-in at /mcp. Signs in by the Authorization header only, never the board's cookie.
  function mcpUser(req) {
    const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1]
    return bearer && (grants.who(bearer) ?? auth.who(req))
  }
  async function mcp(req, res) {
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'www-authenticate, mcp-session-id' }
    for (const [name, value] of Object.entries(cors)) res.setHeader(name, value)
    if (req.method === 'OPTIONS') return res.writeHead(204, { 'access-control-allow-methods': 'POST, GET, DELETE, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id',
      'access-control-max-age': '86400' }).end()
    // Stateless: no stream to open and no session to end.
    if (req.method !== 'POST') return res.writeHead(405, { allow: 'POST, OPTIONS', 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }))
    const body = await read(req)
    const user = mcpUser(req)
    if (!user) {
      const resourceMetadata = grants.origin(req) + '/.well-known/oauth-protected-resource/mcp'
      const invalid = req.headers.authorization ? ', error="invalid_token", error_description="Sign in again."' : ''
      return res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': `Bearer resource_metadata="${resourceMetadata}"${invalid}` })
        .end(JSON.stringify({ error: 'Sign in first.' }))
    }
    await handleMcp(req, res, body, (tool, args) => {
      if (hosted && !readOnlyTools.includes(tool) && hosted.summary(user).readOnly)
        return { error: 'This workspace is read-only until it has an active subscription. Reading still works.' }
      return agent(hosted ? hosted.pool.get(user.workspace.id) : local, user, tool, args)
    }, version)
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('x-frame-options', 'DENY')
    res.setHeader('referrer-policy', 'no-referrer')
    let url
    try { url = new URL(req.url, 'http://host') } catch { return res.writeHead(400).end() }
    if (siteHost && (req.headers['x-forwarded-host']?.split(',')[0].trim() || req.headers.host)?.toLowerCase() === siteHost) {
      if ((req.method === 'GET' || req.method === 'HEAD') && req.url.startsWith('/media/'))
        return sendMedia(req, res, req.url.split('?')[0])
      if (req.method !== 'GET' || url.pathname !== '/' && url.pathname !== '/index.html')
        return res.writeHead(308, { location: new URL(env.DUSKBOARD_ORIGIN).origin + req.url }).end()
      if (!existsSync(site)) return res.writeHead(404).end('Build the app first: npx vite build')
      // Without the server mark, the page is the landing page.
      return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }).end(readFileSync(site))
    }
    try {
      if (await grants.handle(req, res, url)) return
      if (url.pathname === '/mcp') return await mcp(req, res)
    } catch (error) {
      if (!error.status) console.error('Request failed', error.message)
      if (!res.headersSent) res.writeHead(error.status ?? 500, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: error.status ? error.message : 'Server error.' }))
      return
    }
    // An app asking for access. Without a known app and redirect there is nowhere safe to send an error, so it's shown
    // here; other problems go back to the app. A valid request gets the board's page, which asks the person.
    if (req.method === 'GET' && url.pathname === '/oauth/authorize') {
      let request
      try { request = grants.check(url.search, req) } catch (error) { return res.writeHead(error.status ?? 400).end() }
      if (request.redirectTo) return res.writeHead(302, { location: request.redirectTo, 'cache-control': 'no-store' }).end()
      if (request.problem) return res.writeHead(400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        .end(`<!DOCTYPE html><meta charset="utf-8"><title>Duskboard</title><p>${request.problem}</p>`)
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/oauth/authorize')) {
      // The public build: the board itself only comes from the API, after login.
      if (!existsSync(site)) return res.writeHead(404).end('Build the app first: npx vite build')
      // The marks tell the page to sign in and use the API instead of browser storage, and which build it is.
      const { html, build } = page()
      return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' })
        .end(html.replace('<head>', `<head><meta name="duskboard-server"><meta name="duskboard-build" content="${build}">`))
    }
    const key = req.method + ' ' + url.pathname
    const json = (status, value) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      .end(value === undefined ? undefined : JSON.stringify(value))
    try {
      if (key === 'GET /up') {
        // The desktop app syncs again when the version, or where planning files go, changes.
        const user = auth.who(req)
        if (!hosted) return json(200, { version: local.board.version(), ...(user && { planningFiles: planningFiles(local.board, user) }) })
        const board = user && hosted.pool.get(user.workspace.id).board
        return json(200, user ? { version: board.version(), workspace: user.workspace.id, planningFiles: planningFiles(board, user) }
          // Older desktop clients poll without a cookie. Give them a retry interval without disclosing any board version.
          : { hosted: true, version: Math.floor(Date.now() / 30000) })
      }
      // Resolve the session after the body has arrived, never retain a workspace across an await.
      const body = req.method === 'POST' ? await read(req, key === 'POST /api/stripe') : {}
      let out
      if (publicRoutes[key]) out = await publicRoutes[key](body, req)
      else {
        const user = auth.who(req)
        if (!user) return json(401, { error: 'Sign in first.', ...(hosted && { hosted: true, emailEnabled: hosted.emailEnabled }), ...(auth.noAccounts() && { setup: true }) })
        const expected = req.headers['x-duskboard-workspace'] ?? url.searchParams.get('workspace')
        if (hosted && expected && expected !== user.workspace.id) throw fail(409, 'Workspace changed. Reload the board.')
        if (key === 'POST /api/logout') out = auth.logout(user)
        else if (key === 'POST /api/token') out = auth.issueToken(user)
        else if (consentRoutes[key]) {
          if (!user.session) throw fail(403, 'Sign in on the board first.')
          out = consentRoutes[key](body, user, req)
        }
        else if (hosted && hosted.privateRoutes[key]) {
          if (!user.session) throw fail(403, 'Sign in on the board first.')
          out = await hosted.privateRoutes[key](body, user)
        } else {
          const workspace = hosted ? hosted.pool.get(user.workspace.id) : local
          if (key === 'GET /api/events') {
            const valid = () => {
              const current = auth.who(req)
              return current && current.workspace?.id === user.workspace?.id
            }
            return workspace.subscribe(res, valid, existsSync(site) ? page().build : undefined, user)
          }
          const route = boardRoutes(workspace)[key]
          if (!route) throw fail(404, 'Not found.')
          // A copy of a repo still records its syncs: that changes nothing on the board.
          if (hosted && req.method === 'POST' && !(url.pathname === '/agent' && ['list_tasks', 'repo_changes'].includes(body.tool))
            && url.pathname !== '/api/synced' && hosted.summary(user).readOnly) throw fail(402, 'This workspace is read-only.')
          out = route(body, user)
        }
      }
      if (out.cookie) res.setHeader('set-cookie', out.cookie)
      if (out.file) return res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store',
        'content-disposition': 'attachment; filename="duskboard.db"' }).end(out.file)
      json(out.status ?? 200, out.value)
    } catch (error) {
      if (error.errcode === 13) return json(413, { error: 'Workspace storage limit reached.' })
      if (!error.status) console.error('Request failed', error.message)
      json(error.status ?? 500, { error: error.status ? error.message : 'Server error.' })
    }
  })

  async function backup() {
    try {
      grants.prune()
      if (hosted) await hosted.maintenance()
      else local.backup(path.join(path.dirname(file), 'backups'), 'duskboard')
    } catch (error) { console.error('Backup failed:', error.message) }
  }
  void backup()
  setInterval(backup, 3600e3).unref()
  setInterval(() => hosted ? hosted.pool.tick() : local.heartbeat(), 30e3).unref()
  process.on('SIGTERM', () => { (hosted || local).close(); process.exit(0) })
  server.listen(Number(process.env.PORT ?? 8080), () => console.log(`Duskboard listening on port ${server.address().port}`))
}
