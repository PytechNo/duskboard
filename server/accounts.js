import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openWorkspace } from './workspace.js'
import { day } from './billing.js'
import { fail, hashPassword, secret } from './auth.js'

export function emailAddress(value) {
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value.trim()))
    throw fail(400, 'Enter a valid email address.')
  return value.trim().toLowerCase()
}

export function openAccounts(folder) {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path.join(folder, '..', 'accounts.db'))
  db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS accounts (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, owner INTEGER NOT NULL REFERENCES accounts,
      plan TEXT NOT NULL CHECK(plan IN ('personal','team')), status TEXT NOT NULL, trial_end INTEGER NOT NULL,
      status_since INTEGER NOT NULL, customer TEXT UNIQUE, checkout TEXT, subscription TEXT UNIQUE, sub_created INTEGER,
      UNIQUE(owner, plan));
    CREATE TABLE IF NOT EXISTS members (
      user INTEGER REFERENCES accounts, workspace TEXT REFERENCES workspaces ON DELETE CASCADE, PRIMARY KEY(user, workspace));
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user INTEGER NOT NULL, created INTEGER NOT NULL,
      workspace TEXT NOT NULL, FOREIGN KEY(user, workspace) REFERENCES members ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, user INTEGER NOT NULL, profile TEXT,
      workspace TEXT NOT NULL, FOREIGN KEY(user, workspace) REFERENCES members ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS links (id TEXT PRIMARY KEY, kind TEXT NOT NULL, email TEXT NOT NULL, expires INTEGER NOT NULL,
      workspace TEXT REFERENCES workspaces ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS uploaded (name TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS migration (workspace TEXT PRIMARY KEY REFERENCES workspaces);`)
  return db
}

// Keep file creation and its membership together. No client supplies a path or an id.
export function transaction(db, pool, fn) {
  const created = []
  db.exec('BEGIN IMMEDIATE')
  function create(owner, name, plan, trialEnd = Date.now() + 7 * day, from) {
    const id = randomUUID()
    db.prepare(`INSERT INTO workspaces (id,name,owner,plan,status,trial_end,status_since)
      VALUES (?,?,?,?,?,?,?)`).run(id, name, owner, plan, from ? 'complimentary' : 'trial', trialEnd, Date.now())
    db.prepare('INSERT INTO members VALUES (?,?)').run(owner, id)
    created.push(id)
    const file = pool.file(id)
    if (from) from.prepare('VACUUM INTO ?').run(file)
    const copy = openWorkspace(file, true)
    try {
      if (from) {
        copy.board.db.exec(`PRAGMA secure_delete = ON; DELETE FROM sessions; DELETE FROM tokens; DELETE FROM users;
          DROP TABLE IF EXISTS oauth_tokens; DROP TABLE IF EXISTS oauth_codes; DROP TABLE IF EXISTS oauth_clients; VACUUM`)
      }
    } finally { copy.close() }
    return id
  }
  try {
    const result = fn(create)
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    for (const id of created) pool.remove(id)
    throw error
  }
}

// Explicit first boot only. Stop the old writer before switching. Keep the original database intact for rollback.
// Fail closed if there is any ambiguity about which legacy login should own the board.
export function migrate(db, pool, file, ownerEmail) {
  if (db.prepare('SELECT 1 FROM migration').get()) return
  if (db.prepare('SELECT 1 FROM accounts').get() || !existsSync(file))
    throw new Error('Migration requires the original database and an empty accounts database.')
  const email = emailAddress(ownerEmail)
  const before = new DatabaseSync(file, { readOnly: true })
  try {
    if (before.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Original board failed its integrity check.')
    const users = before.prepare('SELECT * FROM users').all()
    if (users.length !== 1) throw new Error('Expected exactly one legacy login. Map the accounts before migrating.')
    const user = users[0]
    transaction(db, pool, create => {
      const id = db.prepare('INSERT INTO accounts (email,name,hash) VALUES (?,?,?)').run(email, user.name, user.hash).lastInsertRowid
      const workspace = create(id, 'Owner workspace', 'team', 0, before)
      for (const s of before.prepare('SELECT * FROM sessions WHERE user = ?').all(user.id))
        db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(s.id, id, s.created, workspace)
      for (const t of before.prepare('SELECT * FROM tokens WHERE user = ?').all(user.id))
        db.prepare('INSERT INTO tokens VALUES (?,?,?,?)').run(t.id, id, t.profile, workspace)
      db.prepare('INSERT INTO migration VALUES (?)').run(workspace)
    })
  } finally { before.close() }
}

// Only the owner can export. Never give them another person's hosted password hash.
// Preserve the owner's sign-in and workspace-scoped token hashes. Other logins start locked
// until the new server's administrator issues a local password with add-user.
export function exportBoard(db, board, workspace) {
  const dir = mkdtempSync(path.join(tmpdir(), 'duskboard-'))
  try {
    const file = path.join(dir, 'duskboard.db')
    board.db.prepare('VACUUM INTO ?').run(file)
    const copy = new DatabaseSync(file)
    try {
      copy.exec('PRAGMA journal_mode=DELETE; DELETE FROM users; DELETE FROM tokens; DELETE FROM sessions')
      for (const a of db.prepare('SELECT a.* FROM accounts a JOIN members m ON a.id=m.user WHERE m.workspace=?').all(workspace.id))
        copy.prepare('INSERT INTO users VALUES (?,?,?)').run(a.id, a.email, a.id === workspace.owner ? a.hash : hashPassword(secret()))
      for (const t of db.prepare('SELECT * FROM tokens WHERE workspace=?').all(workspace.id))
        copy.prepare('INSERT INTO tokens VALUES (?,?,?)').run(t.id, t.user, t.profile)
    } finally { copy.close() }
    return readFileSync(file)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
