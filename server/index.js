// Duskboard's server: one board for every device, live updates and the MCP tools.
//   node server/index.js                          serves on PORT (8080)
//   node server/index.js add-user <name>          creates the account, or resets its password; prints the password
//   node server/index.js add-token <name> [profile]  an MCP token for that account; prints it
// Without the command line: the first account on the sign-in page (with the setup code the server prints), and tokens
// from the desktop app's Settings.
// The database is DUSKBOARD_DB (data/duskboard.db); daily backups go in a backups folder beside it.
import http from 'node:http'
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyAgent, applyDiff, blankPlan, dayKey, offset, parsePlan } from '../src/model.ts'
import { openBoard } from './db.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const file = process.env.DUSKBOARD_DB || path.join(here, '../data/duskboard.db')
const board = openBoard(file)
const { db } = board

const sha = text => createHash('sha256').update(text).digest('hex')
const secret = () => randomBytes(32).toString('base64url')
const hashPassword = (password, salt = randomBytes(16).toString('hex')) => salt + ':' + scryptSync(password, salt, 64).toString('hex')
function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':')
  return timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(password, salt, 64))
}

const [command, name, profile] = process.argv.slice(2)
if (command === 'add-user' && name) {
  const password = secret()
  db.prepare('INSERT INTO users (name, hash) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET hash = excluded.hash')
    .run(name, hashPassword(password))
  // A new password signs the account out everywhere, AI tokens included.
  const { id } = db.prepare('SELECT id FROM users WHERE name = ?').get(name)
  db.prepare('DELETE FROM sessions WHERE user = ?').run(id)
  db.prepare('DELETE FROM tokens WHERE user = ?').run(id)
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
if (command) board.close()
else serve()

function serve() {
  const site = path.join(here, '../site/index.html')
  // The page as built, and a short id for that build. Each open window compares its own with the one its live updates
  // bring, and loads a new page after a deploy. Both come from the file as it is now, so they always agree.
  const page = () => { const html = readFileSync(site, 'utf8'); return { html, build: sha(html).slice(0, 16) } }
  const sessionDays = 90
  const failures = new Map()
  const dummy = hashPassword(secret())
  const streams = new Map()
  const current = () => board.load() ?? blankPlan
  // The first account is made on the sign-in page, with a code only the server's log shows, so whoever finds the
  // address first can't take the board.
  const noAccounts = () => !db.prepare('SELECT 1 FROM users').get()
  const setupCode = secret()
  if (noAccounts()) console.log(`No account yet. To create the first one, open the board and enter this setup code: ${setupCode}`)

  // Who is asking: an MCP token, or the session cookie set at login.
  function who(req) {
    const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1]
    if (bearer) {
      const token = db.prepare('SELECT user, profile FROM tokens WHERE id = ?').get(sha(bearer))
      return token && { user: token.user, profile: token.profile ?? undefined }
    }
    const cookie = req.headers.cookie?.match(/(?:^|;\s*)duskboard=([^;]+)/)?.[1]
    const session = cookie && db.prepare('SELECT user FROM sessions WHERE id = ? AND created > ?')
      .get(sha(cookie), Date.now() - sessionDays * 864e5)
    return session && { user: session.user, session: sha(cookie) }
  }

  // Failed logins are limited per account name: behind two proxies, the visitor's address can't be trusted.
  function login({ name, password }) {
    if (typeof name !== 'string' || typeof password !== 'string') return { status: 400 }
    const now = Date.now()
    const recent = (failures.get(name) ?? []).filter(t => t > now - 15 * 60e3)
    if (recent.length >= 5) return { status: 429 }
    const user = db.prepare('SELECT id, hash FROM users WHERE name = ?').get(name)
    // Unknown names take as long to refuse as wrong passwords.
    if (!checkPassword(password, user?.hash ?? dummy) || !user) {
      if (failures.size > 1000) for (const [key, times] of failures) if (times.at(-1) < now - 15 * 60e3) failures.delete(key)
      failures.set(name, [...recent, now])
      return { status: 401 }
    }
    failures.delete(name)
    const token = secret()
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha(token), user.id, now)
    return { status: 204, cookie: `duskboard=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${sessionDays * 86400}` }
  }

  const fail = (status, message) => Object.assign(new Error(message), { status })
  function read(req) {
    // The JSON type also keeps other sites from posting here: browsers only send it cross-site after asking.
    if (!req.headers['content-type']?.startsWith('application/json')) throw fail(415, 'Send JSON.')
    return new Promise((resolve, reject) => {
      let text = ''
      req.setEncoding('utf8')
      req.on('data', chunk => {
        text += chunk
        if (text.length > 5e6) { reject(fail(413, 'Too large.')); req.destroy() }
      })
      req.on('end', () => { try { resolve(JSON.parse(text)) } catch { reject(fail(400, 'Send JSON.')) } })
      req.on('error', reject)
    })
  }

  // Every open window gets the board after each change, whoever made it, with each repo's changes not in its files yet.
  function broadcast(event) {
    const data = JSON.stringify({ ...event, drift: board.drift() })
    for (const res of streams.keys()) res.write(`data: ${data}\n\n`)
  }
  // Heartbeats keep proxies from closing idle streams, and end those whose session is gone.
  setInterval(() => {
    for (const [res, req] of streams) if (who(req)) res.write(': ping\n\n'); else res.end()
  }, 30e3).unref()

  const routes = {
    'GET /up': () => ({ value: { version: board.version() } }),
    'POST /api/login': async req => login(await read(req)),
    'POST /api/logout': (_req, user) => {
      if (user.session) db.prepare('DELETE FROM sessions WHERE id = ?').run(user.session)
      return { status: 204, cookie: 'duskboard=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0' }
    },
    'POST /api/setup': async req => {
      const { name, password, code } = await read(req)
      if (typeof code !== 'string' || !timingSafeEqual(Buffer.from(sha(code)), Buffer.from(sha(setupCode)))) throw fail(403, 'Wrong setup code.')
      if (typeof name !== 'string' || !name.trim() || name.length > 60 || typeof password !== 'string' || password.length < 12)
        throw fail(400, 'Choose a name, and a password of at least 12 characters.')
      if (!noAccounts()) throw fail(409, 'There is an account already.')
      db.prepare('INSERT INTO users (name, hash) VALUES (?, ?)').run(name.trim(), hashPassword(password))
      return login({ name: name.trim(), password })
    },
    // A token for the MCP server on the computer asking (the desktop app saves it there). Only a signed-in person.
    'POST /api/token': async (req, user) => {
      await read(req)
      if (!user.session) throw fail(403, 'Sign in on the board first.')
      const token = secret()
      db.prepare('INSERT INTO tokens VALUES (?, ?, ?)').run(sha(token), user.user, null)
      return { value: { token } }
    },
    'GET /api/plan': () => ({ value: { plan: current(), version: board.version(), drift: board.drift() } }),
    'GET /api/events': (req, _user, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
      const build = existsSync(site) ? page().build : undefined
      res.write(`data: ${JSON.stringify({ plan: current(), version: board.version(), drift: board.drift(), build })}\n\n`)
      streams.set(res, req)
      req.on('close', () => streams.delete(res))
    },
    // A diff from planDiff, merged into the stored board. Anything that would break the board is refused.
    'POST /api/changes': async req => {
      const diff = await read(req)
      const saved = board.update(before => {
        try { return parsePlan(JSON.stringify(applyDiff(before ?? blankPlan, diff))) }
        catch { throw fail(400, 'That change would leave the board invalid.') }
      })
      broadcast(saved)
      return { value: saved }
    },
    'POST /api/planning-edits': async (req, user) => {
      const { version, file, edits } = await read(req)
      if (!Number.isInteger(version) || !['TODO.md', 'PLAN.md'].includes(file) || !Array.isArray(edits) || !edits.length)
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
    // The MCP tools (electron/mcp.js). Errors go back as { error } for the AI to read.
    'POST /agent': async (req, user) => {
      const { tool, args = {} } = await read(req)
      if (tool === 'repo_changes') return { value: { value: { changes: board.repoChanges(args.repo) } } }
      if (tool === 'mark_synced') {
        const synced = board.markSynced(Array.isArray(args.ids) ? args.ids : [])
        if (synced) broadcast({})
        return { value: { value: { synced } } }
      }
      if (tool === 'rename_repo') try {
        const saved = board.renameRepo(String(args.from ?? ''), String(args.to ?? ''))
        broadcast({ ...saved, message: 'Repo renamed by AI' })
        return { value: { value: { from: args.from, to: args.to, renamed: saved.plan.tasks.filter(t => t.repos.includes(args.to)).length } } }
      } catch (error) { return { value: { error: error.message } } }
      let result, message
      try {
        const saved = board.update(before => {
          const out = applyAgent(before ?? blankPlan, { tool, args }, dayKey(), user.profile)
          result = out.result
          message = out.message
          return out.plan
        })
        if (saved) broadcast({ ...saved, message })
        return { value: { value: result } }
      } catch (error) { return { value: { error: error.message } } }
    },
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('x-frame-options', 'DENY')
    res.setHeader('referrer-policy', 'no-referrer')
    const url = new URL(req.url, 'http://host')
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      // The public build: the board itself only comes from the API, after login.
      if (!existsSync(site)) return res.writeHead(404).end('Build the app first: npx vite build')
      // The marks tell the page to sign in and use the API instead of browser storage, and which build it is.
      const { html, build } = page()
      return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' })
        .end(html.replace('<head>', `<head><meta name="duskboard-server"><meta name="duskboard-build" content="${build}">`))
    }
    const route = routes[`${req.method} ${url.pathname}`]
    const json = (status, value) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      .end(value === undefined ? undefined : JSON.stringify(value))
    if (!route) return json(404, { error: 'Not found.' })
    try {
      const user = who(req)
      if (!user && !['/up', '/api/login', '/api/setup'].includes(url.pathname))
        return json(401, { error: 'Sign in first.', ...(noAccounts() && { setup: true }) })
      const out = await route(req, user, res)
      if (!out) return
      if (out.cookie) res.setHeader('set-cookie', out.cookie)
      json(out.status ?? 200, out.value)
    } catch (error) {
      if (!error.status) console.error(error)
      json(error.status ?? 500, { error: error.status ? error.message : 'Server error.' })
    }
  })

  // A copy of the database each day, kept two weeks.
  function backup() {
    const dir = path.join(path.dirname(file), 'backups')
    mkdirSync(dir, { recursive: true })
    const today = path.join(dir, `duskboard-${dayKey()}.db`)
    try { if (!existsSync(today)) db.prepare('VACUUM INTO ?').run(today) } catch (error) { console.error('Backup failed:', error.message) }
    for (const name of readdirSync(dir)) {
      const day = name.match(/^duskboard-(\d{4}-\d\d-\d\d)\.db$/)?.[1]
      if (day && day < offset(dayKey(), -14)) rmSync(path.join(dir, name))
    }
  }
  backup()
  setInterval(backup, 3600e3).unref()

  // Docker stops containers with SIGTERM; closing the database first leaves it whole.
  process.on('SIGTERM', () => { board.close(); process.exit(0) })
  server.listen(Number(process.env.PORT ?? 8080), () => console.log(`Duskboard listening on port ${server.address().port}`))
}
