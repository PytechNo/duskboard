import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'

export const fail = (status, message) => Object.assign(new Error(message), { status })
export const sha = text => createHash('sha256').update(text).digest('hex')
export const secret = () => randomBytes(32).toString('base64url')
export const hashPassword = (password, salt = randomBytes(16).toString('hex')) => salt + ':' + scryptSync(password, salt, 64).toString('hex')
const dummy = hashPassword(secret())
export function checkPassword(password, stored = dummy) {
  const [salt, hash] = stored.split(':')
  return timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(password, salt, 64))
}

export function rateLimit(max, interval = 15 * 60e3) {
  const hits = new Map()
  return key => {
    const now = Date.now()
    const recent = (hits.get(key) ?? []).filter(t => t > now - interval)
    if (recent.length >= max) throw fail(429, 'Too many attempts. Please wait and try again.')
    if (hits.size >= 5000) {
      for (const [name, times] of hits) if (times.at(-1) <= now - interval) hits.delete(name)
      if (hits.size >= 5000 && !hits.has(key)) throw fail(429, 'Please try again later.')
    }
    hits.set(key, [...recent, now])
    return () => hits.delete(key)
  }
}

export function visitor(req) {
  const ip = req.headers['cf-connecting-ip']
  return process.env.DUSKBOARD_TRUST_CLOUDFLARE === '1' && isIP(ip) ? ip : req.socket.remoteAddress
}

const sessionDays = 90
const cookie = token => `duskboard=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${token ? sessionDays * 86400 : 0}`
export function authentication(db, hosted) {
  const attempts = rateLimit(5)
  const noAccounts = () => !hosted && !db.prepare('SELECT 1 FROM users').get()
  const setupCode = secret()
  if (noAccounts()) console.log(`No account yet. To create the first one, open the board and enter this setup code: ${setupCode}`)

  function session(user, workspace) {
    const token = secret()
    const values = [sha(token), user, Date.now()]
    if (hosted) db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(...values, workspace)
    else db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(...values)
    return { status: 204, cookie: cookie(token) }
  }
  function verify(name, password) {
    if (typeof name !== 'string' || typeof password !== 'string' || name.length > 320 || password.length > 4096)
      throw fail(400, 'Enter your sign-in details.')
    if (hosted) name = name.toLowerCase().trim()
    const clear = attempts(name)
    const user = db.prepare(hosted ? 'SELECT id, hash FROM accounts WHERE email = ?' : 'SELECT id, hash FROM users WHERE name = ?').get(name)
    if (!checkPassword(password, user?.hash) || !user) throw fail(401, 'Incorrect sign-in details.')
    clear()
    return user.id
  }
  function who(req) {
    const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1]
    const sid = req.headers.cookie?.match(/(?:^|;\s*)duskboard=([^;]+)/)?.[1]
    const record = bearer ? db.prepare('SELECT * FROM tokens WHERE id = ?').get(sha(bearer))
      : sid && db.prepare('SELECT * FROM sessions WHERE id = ? AND created > ?').get(sha(sid), Date.now() - sessionDays * 864e5)
    if (!record) return
    const user = { user: record.user, profile: record.profile ?? undefined, session: bearer ? undefined : record.id }
    if (hosted) {
      user.workspace = hosted.membership(record.user, record.workspace)
      if (!user.workspace) return
    }
    return user
  }
  function login({ name, email, password }) {
    const id = verify(hosted ? email : name, password)
    return session(id, hosted?.home(id))
  }
  function setup({ name, password, code }) {
    if (hosted) throw fail(404, 'Not found.')
    if (typeof code !== 'string' || !timingSafeEqual(Buffer.from(sha(code)), Buffer.from(sha(setupCode)))) throw fail(403, 'Wrong setup code.')
    if (typeof name !== 'string' || !name.trim() || name.length > 60 || typeof password !== 'string' || password.length < 12)
      throw fail(400, 'Choose a name, and a password of at least 12 characters.')
    if (!noAccounts()) throw fail(409, 'There is an account already.')
    db.prepare('INSERT INTO users (name, hash) VALUES (?, ?)').run(name.trim(), hashPassword(password))
    return login({ name: name.trim(), password })
  }
  function logout(user) {
    if (user.session) db.prepare('DELETE FROM sessions WHERE id = ?').run(user.session)
    return { status: 204, cookie: cookie('') }
  }
  function issueToken(user) {
    if (!user.session) throw fail(403, 'Sign in on the board first.')
    const token = secret()
    if (hosted) db.prepare('INSERT INTO tokens VALUES (?, ?, NULL, ?)').run(sha(token), user.user, user.workspace.id)
    else db.prepare('INSERT INTO tokens VALUES (?, ?, NULL)').run(sha(token), user.user)
    return { value: { token } }
  }
  return { who, noAccounts, login, logout, session, setup, verify, issueToken }
}
