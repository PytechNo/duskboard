// The board's SQLite database. Only the server opens it.
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { blankPlan, parsePlan, renameRepo as renamed, taskChanges } from '../src/model.ts'

export function openBoard(file) {
  mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  // busy_timeout: during a deploy the old and new containers share the file, and one may wait for the other's write.
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, position INTEGER NOT NULL,
      name TEXT NOT NULL, icon TEXT NOT NULL, color TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, position INTEGER NOT NULL, project TEXT NOT NULL,
      title TEXT NOT NULL, status TEXT NOT NULL, priority TEXT NOT NULL, date TEXT NOT NULL, date_kind TEXT NOT NULL,
      completed TEXT NOT NULL, notes TEXT NOT NULL, items TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS changes (id INTEGER PRIMARY KEY, at TEXT NOT NULL, repo TEXT NOT NULL, task TEXT NOT NULL,
      title TEXT NOT NULL, summary TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, user INTEGER NOT NULL, profile TEXT)`)
  // Added after the first release. NULL until the next save: the board then fills repos in from each task's notes,
  // and puts projects from before profiles in a Work profile.
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('tasks') WHERE name = 'repos'`).get()) db.exec('ALTER TABLE tasks ADD COLUMN repos TEXT')
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('projects') WHERE name = 'profile'`).get()) db.exec('ALTER TABLE projects ADD COLUMN profile TEXT')

  const setting = key => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value
  // The board's own id, made once and kept in its file, so backups, exports and moves keep it. Planning blocks name it
  // and sync only with this board. Random, so it says nothing about the board or its owner.
  db.prepare('INSERT OR IGNORE INTO settings VALUES (?, ?)').run('board', randomUUID().replaceAll('-', '').slice(0, 12))
  const id = setting('board')
  // Where repos keep this board's tasks: 'local', a file in each clone that Git ignores, or 'tracked', a block in the
  // repo's TODO.md or PLAN.md. Unset until someone chooses, when the server picks by the kind of board.
  const planningFiles = () => setting('planning')
  const setPlanningFiles = mode => db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run('planning', mode)
  // Checked and brought up to date like an imported backup: boards from older versions get profiles and repos.
  function load() {
    const user = setting('user')
    if (user === undefined) return null
    return parsePlan(JSON.stringify({
      user,
      profiles: db.prepare('SELECT id, name FROM profiles ORDER BY position').all(),
      projects: db.prepare('SELECT id, name, icon, color, profile FROM projects ORDER BY position').all()
        .map(({ profile, ...p }) => profile === null ? p : { ...p, profile }),
      tasks: db.prepare('SELECT * FROM tasks ORDER BY position').all().map(t => ({
        id: t.id, title: t.title, project: t.project, status: t.status, priority: t.priority, date: t.date,
        dateKind: t.date_kind, completed: t.completed, notes: t.notes, items: JSON.parse(t.items),
        repos: t.repos === null ? undefined : JSON.parse(t.repos),
      })),
    }))
  }
  const version = () => Number(setting('version') ?? 0)

  // Reads the board, changes it and writes it back as one transaction, so two processes never interleave.
  // change gets the stored board (null if none yet) and returns the new one, or nothing to leave it as it is.
  // shortcut: rewrites every row on each change, fine for thousands of tasks; switch to per-row upserts if saving lags.
  // Each save also logs what changed on tasks, per repo, until that repo's planning block is synced or the change is acknowledged manually.
  function update(change, { logged = true } = {}) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const before = load()
      const plan = change(before)
      if (!plan) { db.exec('COMMIT'); return null }
      const profile = db.prepare('INSERT INTO profiles VALUES (?, ?, ?)')
      const project = db.prepare('INSERT INTO projects (id, position, name, icon, color, profile) VALUES (?, ?, ?, ?, ?, ?)')
      const task = db.prepare(`INSERT INTO tasks (id, position, project, title, status, priority, date, date_kind,
        completed, notes, items, repos) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      db.exec('DELETE FROM profiles; DELETE FROM projects; DELETE FROM tasks')
      plan.profiles.forEach((f, i) => profile.run(f.id, i, f.name))
      plan.projects.forEach((p, i) => project.run(p.id, i, p.name, p.icon, p.color, p.profile))
      plan.tasks.forEach((t, i) => task.run(t.id, i, t.project, t.title, t.status, t.priority, t.date, t.dateKind,
        t.completed, t.notes, JSON.stringify(t.items), JSON.stringify(t.repos)))
      const set = db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)')
      set.run('user', plan.user)
      set.run('version', String(version() + 1))
      if (before && logged) {
        const log = db.prepare('INSERT INTO changes (at, repo, task, title, summary) VALUES (?, ?, ?, ?, ?)')
        const at = new Date().toLocaleString('sv-SE').slice(0, 16)
        for (const c of taskChanges(before.tasks, plan.tasks, [...plan.projects, ...before.projects]))
          for (const repo of c.repos) log.run(at, repo, c.task, c.title, c.summary)
      }
      db.exec('COMMIT')
      return { plan, version: version() }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  // The repo change log lives here, not on the board.
  const repoChanges = repo => db.prepare(`SELECT id, at, repo, task, title, summary FROM changes
    WHERE synced = 0 AND (?1 IS NULL OR repo = ?1) ORDER BY id`).all(repo ?? null)
  const markSynced = ids => ids.reduce((n, id) =>
    n + Number(db.prepare('UPDATE changes SET synced = 1 WHERE id = ? AND synced = 0').run(id).changes), 0)
  // How many changes each repo's files don't show yet, for the board's drift warning.
  const drift = () => Object.fromEntries(db.prepare('SELECT repo, COUNT(*) AS n FROM changes WHERE synced = 0 GROUP BY repo')
    .all().map(r => [r.repo, r.n]))

  // A repo's new id, on its tasks and in its log. Its planning files don't change, so nothing new is logged.
  const renameRepo = (from, to) => update(before => {
    const plan = renamed(before ?? blankPlan, from, to)
    db.prepare('UPDATE changes SET repo = ? WHERE repo = ?').run(to, from)
    return plan
  }, { logged: false })

  return { db, id, load, version, update, repoChanges, markSynced, drift, renameRepo, planningFiles, setPlanningFiles,
    close: () => db.close() }
}
