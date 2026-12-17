import path from 'node:path'
import { existsSync } from 'node:fs'
import { authentication, fail, hashPassword, rateLimit, secret, sha, visitor } from './auth.js'
import { openAccounts, emailAddress, exportBoard, migrate, transaction } from './accounts.js'
import { workspacePool } from './workspace.js'
import { billing, day, writable } from './billing.js'
import { backups } from './backups.js'
import { oauth } from './oauth.js'

async function deliver(env, email, kind, link) {
  if (!env.RESEND_API_KEY || !env.DUSKBOARD_FROM) throw fail(503, 'Email delivery is not configured.')
  const subject = { signup: 'Finish setting up Duskboard', invite: 'Join a Duskboard team', reset: 'Reset your Duskboard password' }[kind]
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.DUSKBOARD_FROM, to: [email], subject,
      text: `${subject}\n\n${link}\n\nThis one-time link expires in ${kind === 'invite' ? '7 days' : '30 minutes'}. If you didn't expect this, ignore the email.` }),
  })
  if (!response.ok) throw fail(502, 'Email could not be sent.')
}

export function openHosted(folder, legacy, { env = process.env, mail = deliver, stripe, s3 } = {}) {
  const origin = new URL(env.DUSKBOARD_ORIGIN)
  if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname)) throw new Error('Set an HTTPS DUSKBOARD_ORIGIN.')
  const db = openAccounts(folder)
  const pool = workspacePool(folder)
  if (env.DUSKBOARD_MIGRATE_OWNER) migrate(db, pool, legacy, env.DUSKBOARD_MIGRATE_OWNER)
  else if (existsSync(legacy) && !db.prepare('SELECT 1 FROM migration').get())
    throw new Error('Existing board found. Configure DUSKBOARD_MIGRATE_OWNER before enabling hosting.')
  const payments = billing(db, origin.origin, env, stripe)
  const emailEnabled = !!(env.RESEND_API_KEY && env.DUSKBOARD_FROM)
  const backup = backups(db, pool, path.join(folder, '..', 'backups', 'hosted'), env, s3)
  const membership = (user, workspace) => db.prepare(`SELECT w.* FROM workspaces w JOIN members m ON w.id=m.workspace
    WHERE m.user=? AND w.id=?`).get(user, workspace)
  const home = user => db.prepare(`SELECT w.id FROM workspaces w JOIN members m ON w.id=m.workspace
    WHERE m.user=? ORDER BY w.status='complimentary' DESC, w.owner=? DESC, w.plan='personal' DESC LIMIT 1`).get(user, user)?.id
  const auth = authentication(db, { membership, home })
  // OAuth grants for /mcp live here too, each naming its workspace as a session does.
  const grants = oauth(db, { hosted: true, membership, configuredOrigin: origin.origin })
  const account = email => db.prepare('SELECT * FROM accounts WHERE email=?').get(email)
  const count = workspace => db.prepare('SELECT count(*) AS n FROM members WHERE workspace=?').get(workspace).n
  const mailByIP = rateLimit(20)
  const mailByEmail = rateLimit(4)
  const invites = rateLimit(20)
  const loginByIP = rateLimit(60)
  const getLink = token => {
    const link = typeof token === 'string' && db.prepare('SELECT * FROM links WHERE id=? AND expires>?').get(sha(token), Date.now())
    if (!link) throw fail(400, 'This link has expired or was already used.')
    return link
  }
  async function send(email, kind, workspace = null) {
    const token = secret()
    const id = sha(token)
    db.prepare('INSERT INTO links VALUES (?,?,?,?,?)').run(id, kind, email, Date.now() + (workspace ? 7 * day : 30 * 60e3), workspace)
    try { await mail(env, email, kind, origin.origin + '/#link=' + token) }
    catch (error) { db.prepare('DELETE FROM links WHERE id=?').run(id); throw error }
  }
  function linkDetails({ token }) {
    const { kind, email } = getLink(token)
    return { value: { kind, email, existing: !!account(email) } }
  }
  function activate({ token, name, password }) {
    const link = getLink(token)
    const { kind, email, workspace } = link
    const existing = account(email)
    if (kind === 'invite') {
      const team = db.prepare("SELECT * FROM workspaces WHERE id=? AND plan='team'").get(workspace)
      if (!team || !writable(team) || count(workspace) >= 10) throw fail(409, 'This team is unavailable or full.')
    }
    if (kind === 'reset' && !existing || kind === 'signup' && existing) throw fail(409, 'Request a new link.')
    if (kind === 'invite' && existing) auth.verify(email, password)
    else if (typeof password !== 'string' || password.length < 12 || password.length > 4096)
      throw fail(400, 'Choose a password of at least 12 characters.')
    if (!existing && (typeof name !== 'string' || !name.trim() || name.length > 60)) throw fail(400, 'Enter your name.')
    return transaction(db, pool, create => {
      if (!db.prepare('DELETE FROM links WHERE id=?').run(link.id).changes) throw fail(409, 'Link already used.')
      let id = existing?.id
      if (!id) {
        id = db.prepare('INSERT INTO accounts (email,name,hash) VALUES (?,?,?)').run(email, name.trim(), hashPassword(password)).lastInsertRowid
        create(id, 'Personal', 'personal')
      } else if (kind === 'reset') {
        db.prepare('UPDATE accounts SET hash=? WHERE id=?').run(hashPassword(password), id)
        db.prepare('DELETE FROM sessions WHERE user=?').run(id)
        db.prepare('DELETE FROM tokens WHERE user=?').run(id)
        grants.revokeUser(id)
        db.prepare("DELETE FROM links WHERE email=? AND kind='reset'").run(email)
      }
      if (workspace) {
        if (count(workspace) >= 10) throw fail(409, 'This team is full.')
        db.prepare('INSERT OR IGNORE INTO members VALUES (?,?)').run(id, workspace)
      }
      return auth.session(id, workspace ?? home(id))
    })
  }
  const publicRoutes = {
    'POST /api/login': (body, req) => { loginByIP(visitor(req)); return auth.login(body) },
    'POST /api/signup': async ({ email }, req) => {
      if (!emailEnabled) throw fail(503, 'Registration is not open yet.')
      mailByIP(visitor(req))
      email = emailAddress(email)
      mailByEmail(email)
      await send(email, account(email) ? 'reset' : 'signup')
      return { status: 204 }
    },
    'POST /api/forgot': ({ email }, req) => {
      mailByIP(visitor(req))
      email = emailAddress(email)
      mailByEmail(email)
      if (account(email)) send(email, 'reset').catch(error => console.error('Password email failed', error.message))
      return { status: 204 }
    },
    'POST /api/link': linkDetails,
    'POST /api/activate': activate,
    'POST /api/stripe': async (raw, req) => {
      await payments.webhook(raw, req.headers['stripe-signature'])
      return { status: 204 }
    },
  }
  function summary(user) {
    const w = user.workspace
    const owner = w.owner === user.user
    const workspaces = db.prepare(`SELECT w.id,w.name,w.plan,w.owner=? AS owner FROM workspaces w
      JOIN members m ON m.workspace=w.id WHERE m.user=? ORDER BY w.name`).all(user.user, user.user)
    return { id: w.id, name: w.name, owner, plan: w.plan, status: w.status, readOnly: !writable(w),
      trialEnd: w.trial_end, members: count(w.id), workspaces, billing: payments.enabled, subscribed: !!w.subscription, emailEnabled }
  }
  function switchTo(user, id) {
    if (typeof id !== 'string' || !membership(user.user, id)) throw fail(403, 'Workspace unavailable.')
    auth.logout(user)
    return auth.session(user.user, id)
  }
  const privateRoutes = {
    'POST /api/switch': (body, user) => switchTo(user, body.workspace),
    'POST /api/team': ({ name }, user) => {
      if (typeof name !== 'string' || !name.trim() || name.length > 60) throw fail(400, 'Enter a team name.')
      const personal = db.prepare("SELECT trial_end FROM workspaces WHERE owner=? AND plan='personal'").get(user.user)
      if (!personal || db.prepare("SELECT 1 FROM workspaces WHERE owner=? AND plan='team'").get(user.user))
        throw fail(409, 'You already own a team.')
      return transaction(db, pool, create => switchTo(user, create(user.user, name.trim(), 'team', personal.trial_end)))
    },
    'POST /api/invite': async ({ email }, user) => {
      const w = user.workspace
      if (w.owner !== user.user || w.plan !== 'team' || !writable(w)) throw fail(403, 'Only an active Team owner can invite.')
      invites(user.user)
      email = emailAddress(email)
      if (count(w.id) >= 10) throw fail(409, 'A team can have up to 10 people.')
      if (membership(account(email)?.id ?? -1, w.id)) throw fail(409, 'Already a member.')
      await send(email, 'invite', w.id)
      return { status: 204 }
    },
    'POST /api/billing': async (_body, user) => {
      if (user.workspace.owner !== user.user) throw fail(403, 'Only the owner can manage billing.')
      const { email } = db.prepare('SELECT email FROM accounts WHERE id=?').get(user.user)
      const { url } = await payments.checkout(user.workspace, email)
      return { value: { url } }
    },
    'POST /api/export': ({ password }, user) => {
      if (user.workspace.owner !== user.user) throw fail(403, 'Only the owner can download this database.')
      const { email } = db.prepare('SELECT email FROM accounts WHERE id=?').get(user.user)
      auth.verify(email, password)
      return { file: exportBoard(db, pool.get(user.workspace.id).board, user.workspace) }
    },
  }
  function maintenance() {
    db.prepare('DELETE FROM links WHERE expires<=?').run(Date.now())
    db.prepare('DELETE FROM sessions WHERE created<=?').run(Date.now() - 90 * day)
    for (const { id } of db.prepare("SELECT id FROM workspaces WHERE status='canceled' AND status_since<=?").all(Date.now() - 30 * day)) {
      db.prepare('DELETE FROM workspaces WHERE id=?').run(id)
      pool.remove(id)
    }
    return backup()
  }
  return { db, auth, grants, pool, publicRoutes, privateRoutes, summary, maintenance, emailEnabled, close() { pool.close(); db.close() } }
}
