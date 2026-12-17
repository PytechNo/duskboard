import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { blankPlan, dayKey, offset } from '../src/model.ts'
import { openBoard } from './db.js'

// Publish only complete snapshots. Uploaders never see the temporary file.
export function backup(db, dir, name) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const today = dayKey()
  const file = path.join(dir, name + '-' + today + '.db')
  if (!existsSync(file)) {
    const tmp = file + '.' + randomUUID()
    try {
      db.prepare('VACUUM INTO ?').run(tmp)
      renameSync(tmp, file)
    } finally { rmSync(tmp, { force: true }) }
  }
  for (const entry of readdirSync(dir)) {
    const day = entry.match(/^(.+)-(\d{4}-\d\d-\d\d)\.db$/)
    if (day?.[1] === name && day[2] < offset(today, -14)) rmSync(path.join(dir, entry))
  }
  return file
}

export function openWorkspace(file, hosted = false) {
  const board = openBoard(file)
  if (hosted) {
    const size = board.db.prepare('PRAGMA page_size').get().page_size
    board.db.exec('PRAGMA max_page_count = ' + Math.floor(50 * 1024 ** 2 / size))
  }
  const streams = new Map()
  // Drift is each person's own: what their copies of each repo don't show yet.
  const snapshot = user => ({ plan: board.load() ?? blankPlan, version: board.version(), drift: board.drift(user?.user), board: board.id })
  // Recheck on every delivery as well as on heartbeat. A switch, password reset or membership
  // change invalidates an open stream before another board can reach it.
  function send(data) {
    for (const [res, { valid, user }] of streams) {
      if (!valid()) { streams.delete(res); res.end() }
      else res.write(typeof data === 'function' ? data(user) : data)
    }
  }
  function subscribe(res, valid, build, user) {
    const initial = JSON.stringify({ ...snapshot(user), build })
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    res.write('data: ' + initial + '\n\n')
    streams.set(res, { valid, user })
    res.once('close', () => { streams.delete(res); workspace.used = Date.now() })
  }
  const workspace = {
    board, snapshot, subscribe, used: Date.now(),
    broadcast: event => send(user => 'data: ' + JSON.stringify({ ...event, drift: board.drift(user?.user) }) + '\n\n'),
    heartbeat: () => send(': ping\n\n'),
    idle: () => !streams.size && Date.now() - workspace.used >= 3600e3,
    backup: (dir, name) => backup(board.db, dir, name),
    close() { for (const res of streams.keys()) res.end(); board.close() },
  }
  return workspace
}

export function workspacePool(folder) {
  const open = new Map()
  const file = id => {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid workspace ID')
    return path.join(folder, id + '.db')
  }
  function get(id) {
    if (!open.has(id)) {
      if (!existsSync(file(id))) throw new Error('Missing workspace database')
      open.set(id, openWorkspace(file(id), true))
    }
    const workspace = open.get(id)
    workspace.used = Date.now()
    return workspace
  }
  function tick() {
    for (const [id, workspace] of open) {
      workspace.heartbeat()
      if (workspace.idle()) { workspace.close(); open.delete(id) }
    }
  }
  function snapshot(id, dir) {
    const source = file(id)
    const changed = Math.max(...[source, source + '-wal'].map(f => statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0))
    const latest = readdirSync(dir).filter(f => f.startsWith(id + '-') && f.endsWith('.db')).sort().at(-1)
    // Refresh quiet boards weekly so a 14-day bucket lifecycle always leaves a usable copy.
    if (latest && statSync(path.join(dir, latest)).mtimeMs >= Math.max(changed, Date.now() - 7 * 864e5)) return
    if (open.has(id)) open.get(id).backup(dir, id)
    else {
      const workspace = openWorkspace(source, true)
      try { workspace.backup(dir, id) } finally { workspace.close() }
    }
  }
  function remove(id) {
    open.get(id)?.close()
    open.delete(id)
    for (const suffix of ['', '-wal', '-shm']) rmSync(file(id) + suffix, { force: true })
  }
  return { file, get, tick, snapshot, remove, close: () => open.forEach(w => w.close()) }
}
