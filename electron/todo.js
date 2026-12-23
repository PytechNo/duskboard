// Reconcile each local repository's Duskboard blocks with the board: the one in its TODO.md or PLAN.md, and the one in
// the clone's own .duskboard/TODO.md, which Git ignores.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { dayKey, onBoard } from '../src/model.ts'
import { blockOwner, claimTodo, parseTodo, syncTodo, validBoard } from '../src/todo.ts'
import { gitDirs, gitPath } from './repos.js'

// Use the spelling on disk for Git and atomic replacements, even on case-insensitive filesystems.
export const planningFiles = dir => readdirSync(dir).filter(name => /^(todo|plan)\.md$/i.test(name))

const read = file => {
  try { return readFileSync(file, 'utf8') } catch (error) { if (error.code === 'ENOENT') return undefined; throw error }
}

// A modify/delete conflict or a partially resolved merge may have no conflict markers.
// A linked worktree has a .git file pointing to its own index.
const run = promisify(execFile)
async function checkIndex(dir, name) {
  const git = path.join(dir, '.git')
  if (!existsSync(path.join(git, 'index')) && !statSync(git, { throwIfNoEntry: false })?.isFile()) return
  // Without Git installed, rely on parseTodo's conflict-marker check rather than stopping every repo's sync.
  const command = gitPath()
  if (!command) return
  const { stdout } = await run(command, ['ls-files', '--unmerged', '--', name], { cwd: dir, windowsHide: true, timeout: 5000 })
  if (stdout) throw new Error(`Resolve the Git conflict in ${name} and stage the resolution to resume sync.`)
}

// What Git leaves in a checkout's own Git folder while an operation is unfinished. Until then the planning file may
// hold an older commit's block: sync must not read it as new edits, rewrite it, or acknowledge drift.
const operations = [['MERGE_HEAD', 'merge'], ['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'],
  ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'], ['sequencer', 'cherry-pick or revert'], ['BISECT_LOG', 'bisect']]

export const operationIn = git => operations.find(([file]) => existsSync(path.join(git.dir, file)))?.[1]

// A failure, so the desktop app and the MCP server retry, and sync resumes by itself once Git is done.
function checkOperation(git) {
  const operation = git && operationIn(git)
  if (operation) throw new Error(`Sync is paused until the ${operation} in progress finishes.`)
}

// Calls Duskboard's server with an AI token or the desktop window's sign-in.
function requester({ address, token, cookie, fetch: send = fetch }) {
  return async (route, body) => {
    const response = await send(new URL(route, address), {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { ...(token && { authorization: 'Bearer ' + token }), ...(cookie && { cookie }),
        ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    })
    if (!response.ok) throw Object.assign(new Error(`Duskboard's server answered ${response.status}.`), { status: response.status })
    return response.status === 204 ? undefined : response.json()
  }
}

// A checkout's Git folders, or nothing outside Git: then the conflict-marker check is all there is.
function gitOf(dir) {
  try { return gitDirs(dir) } catch { /* not a Git checkout */ }
}

// The repo's one opted-in planning file, or nothing when it has none.
function optedIn(dir) {
  const files = planningFiles(dir).map(name => {
    const file = path.join(dir, name)
    return { name, file, text: read(file) }
  }).filter(({ text }) => text !== undefined && parseTodo(text))
  if (files.length > 1) throw new Error('Keep the Duskboard markers in either TODO.md or PLAN.md.')
  return files[0]
}

// Replaces the file only if it still holds what was read, and Git hasn't started an operation since.
function replace({ name, file, text }, next, git) {
  const temp = file + '.' + randomUUID() + '.duskboard'
  try {
    writeFileSync(temp, next, { flag: 'wx' })
    if (read(file) !== text) throw new Error(`${name} changed during sync. Retrying shortly.`)
    checkOperation(git)
    renameSync(temp, file)
  } finally { rmSync(temp, { force: true }) }
}

const unclear = (dir, name) => `${dir}: ${name} has tasks that aren't on this board, so Duskboard won't sync it here ` +
  'until someone chooses this board for it in the desktop app, or empties its block.'

// A clone's own planning file. Git ignores it (excludeLocal), so syncing it never dirties the checkout, and Git never
// rewrites it: it needs no pause during a rebase, and no conflict check.
export const localName = '.duskboard/TODO.md'
export const localFile = dir => path.join(dir, '.duskboard', 'TODO.md')
const localIntro = '# Duskboard\n\nThis file is on this computer only: Git ignores it, through .git/info/exclude. ' +
  'Duskboard keeps the block below in step with the board. Tick boxes or edit tasks here and the board follows. ' +
  'Notes outside the block stay here.\n\n<!-- duskboard:start -->\n<!-- duskboard:end -->\n'

function local(dir) {
  const file = localFile(dir)
  const text = read(file)
  if (text !== undefined && parseTodo(text)) return { name: localName, file, text, local: true }
}

// Ignores .duskboard/ in this clone only. .git/info/exclude is never committed, so no repo or teammate sees it.
function excludeLocal(git) {
  const file = path.join(git.common, 'info', 'exclude')
  const text = read(file) ?? ''
  if (/^\/?\.duskboard\/?[ \t]*\r?$/m.test(text)) return
  mkdirSync(path.dirname(file), { recursive: true })
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  appendFileSync(file, (text && !text.endsWith('\n') ? eol : '') + `# Duskboard's planning files, on this computer only${eol}/.duskboard/${eol}`)
}

// Excluded first, so not even an AI's "git add -A" can pick the file up. A file already there, even without markers,
// is someone's own: it stays as it is.
function createLocal(dir, git, board, today) {
  excludeLocal(git)
  const file = localFile(dir)
  mkdirSync(path.dirname(file), { recursive: true })
  try { writeFileSync(file, syncTodo(localIntro, [], today, board).text, { flag: 'wx' }) }
  catch (error) { if (error.code === 'EEXIST') return; throw error }
  return local(dir)
}

// One copy of a repo, the same for the desktop app and every MCP server on this computer, and different on another
// computer with the same folders. A hash, so the server learns neither the computer nor the folder.
export function cloneId(dir) {
  let where = path.resolve(dir)
  try { where = realpathSync.native(where) } catch { /* gone: its record is forgotten in 30 days */ }
  if (process.platform !== 'linux') where = where.toLowerCase()
  return createHash('sha256').update(os.hostname() + '\0' + where).digest('base64url').slice(0, 22)
}

// The planning-edits route names the file a change came from.
const sourceName = ({ name, local }) => local ? localName : name.toLowerCase() === 'todo.md' ? 'TODO.md' : 'PLAN.md'

// Returns what changed, what failed (to retry), and claims: blocks that may be another board's, waiting for the person
// to choose this board for them (claimBlock). Blocks that belong to another board are left alone without a word.
// A repo may have a block in its TODO.md or PLAN.md, its own local file, or both. On a board whose planning files are
// local, a repo with tasks and neither gets a local file.
export async function syncTodos(connection, repos, today = dayKey()) {
  const request = requester(connection)
  const log = async (tool, args) => {
    const reply = await request('/agent', { tool, args })
    if ('error' in reply) throw new Error(reply.error)
    return reply.value
  }
  // An edit's reply is the next snapshot, without the board's id: keep the id and mode from the first read.
  let snapshot, board, mode, unreachable
  const load = async () => {
    // Read the log first so every change we acknowledge is represented in the board snapshot.
    const { changes } = await log('repo_changes', {})
    const value = { ...await request('/api/plan'), changes }
    if (validBoard(value.board)) board = value.board
    mode = value.planningFiles
    return value
  }
  const messages = []
  const failures = []
  const claims = []
  const tasksForRepo = (repo, plan) => plan.tasks.filter(task => task.repos.some(repoName => repo.names.includes(repoName)))
  // One block. Gives the repo's changes the block now reflects and the board version it shows, 'skip' for another
  // board's block, or false when it failed or waits for Git.
  async function syncBlock(repo, git, planning) {
    try {
      const { name, file, text } = planning
      // Git leaves an ignored file alone.
      const tracked = !planning.local && git
      checkOperation(tracked)
      if (!planning.local) await checkIndex(repo.path, name)
      snapshot ??= await load()
      const block = parseTodo(text)
      // A server from before boards had ids: its blocks sync as before, and a bound block waits for an update.
      if (!board && block.board) throw new Error(`Update Duskboard's server: ${name} names its board, and this server doesn't name itself.`)
      const owner = board && blockOwner(block, board, new Set(snapshot.plan.tasks.map(task => task.id)))
      if (owner === 'other') return 'skip'
      if (owner === 'unclear') { claims.push({ path: repo.path, file: name, message: unclear(repo.path, name) }); return 'skip' }
      let result, changes, version
      for (let attempt = 0; attempt < 3; attempt++) {
        snapshot ??= await load()
        version = snapshot.version
        changes = snapshot.changes.filter(change => repo.names.includes(change.repo))
        result = syncTodo(text, tasksForRepo(repo, snapshot.plan), today, board)
        if (!result.edits.length) break
        if (read(file) !== text) throw new Error(`${name} changed during sync. Retrying shortly.`)
        checkOperation(tracked)
        try {
          const saved = await request('/api/planning-edits', { version: snapshot.version, file: sourceName(planning), edits: result.edits })
          snapshot = saved
          version = saved.version
          changes = saved.changes.filter(change => repo.names.includes(change.repo))
          messages.push(`Applied ${result.edits.length === 1 ? 'a change' : result.edits.length + ' changes'} from ${name} to the board.`)
          // Keep the conflict notes from the merge that produced these edits.
          result = { ...result, text: syncTodo(result.text, tasksForRepo(repo, saved.plan), today, board).text }
          break
        } catch (error) {
          snapshot = undefined
          if (error.status !== 409 || attempt === 2) throw error
        }
      }
      if (read(file) !== text) throw new Error(`${name} changed during sync. Retrying shortly.`)
      if (result.text !== text) {
        replace(planning, result.text, tracked)
        messages.push(`Duskboard updated ${file}.`)
      }
      if (result.conflicts.length) messages.push(`${file}: kept the board's version and recorded the conflict in the block.`)
      return { changes, version }
    } catch (error) {
      failures.push(`${repo.path}: ${error.message}`)
      return false
    }
  }
  // What each copy's planning files now show, recorded on the board at the end, for its drift warning.
  const clones = []
  for (const repo of repos) {
    const git = gitOf(repo.path)
    if (git?.linked) continue
    let tracked, own
    try {
      tracked = optedIn(repo.path)
      own = local(repo.path)
    } catch (error) {
      failures.push(`${repo.path}: ${error.message}`)
      continue
    }
    const results = []
    for (const planning of [tracked, own]) if (planning) results.push(await syncBlock(repo, git, planning))
    // On a board that keeps planning files local, a repo with tasks gets its own file, unless it has a block this board
    // syncs. Not while its tracked block failed or waits for Git: even reading the board would break that pause.
    if (!own && git && !unreachable && !results.includes(false)) try {
      // Learning the board's mode takes a read. If the server can't answer, say so once, not for every repo.
      try { snapshot ??= await load() } catch (error) { unreachable = true; throw error }
      const held = tracked && [undefined, board].includes(parseTodo(tracked.text).board)
      if (!held && mode === 'local' && board && tasksForRepo(repo, snapshot.plan).some(task => onBoard(task, today))) {
        const created = createLocal(repo.path, git, board, today)
        if (created) {
          messages.push(`Duskboard created ${created.file}, which Git ignores.`)
          results.push(await syncBlock(repo, git, created))
        }
      }
    } catch (error) {
      failures.push(`${repo.path}: ${error.message}`)
      results.push(false)
    }
    // A change is handled once every block of this board in the repo reflects it, and the copy then shows the oldest
    // version any of them does. A copy without a block of this board shows none.
    const synced = results.filter(result => result !== 'skip')
    if (synced.includes(false)) continue
    if (!synced.length) { clones.push({ clone: { id: cloneId(repo.path), version: null } }); continue }
    const handled = synced.map(result => result.changes)
      .reduce((all, changes) => all.filter(change => changes.some(c => c.id === change.id)))
    try {
      checkOperation(tracked && git)
      clones.push({ clone: { id: cloneId(repo.path), names: repo.names, version: Math.min(...synced.map(result => result.version)) },
        git: tracked && git })
      if (!handled.length) continue
      await log('mark_synced', { ids: handled.map(c => c.id) })
      if (snapshot) snapshot.changes = snapshot.changes.filter(c => !handled.some(h => h.id === c.id))
    } catch (error) {
      failures.push(`${repo.path}: ${error.message}`)
    }
  }
  // Not for a copy where Git has since started an operation: its file may no longer show what was synced. A server from
  // before copies were recorded answers 404. Another failure matters only when nothing else did.
  const busy = git => { try { checkOperation(git); return false } catch { return true } }
  const record = clones.filter(({ git }) => !busy(git)).map(({ clone }) => clone)
  if (!unreachable) for (let at = 0; at < record.length; at += 500) try {
    await request('/api/synced', { clones: record.slice(at, at + 500) })
  } catch (error) {
    if (error.status !== 404 && !failures.length) failures.push(`Couldn't record this computer's sync: ${error.message}`)
    break
  }
  return { messages, failures, claims }
}

// The person chose the signed-in board for a block that syncTodos listed as a claim. Only its opening line changes, with
// the same checks as a sync. The next sync then drops the tasks that aren't on this board and writes this board's.
export async function claimBlock(connection, dir, name) {
  const git = gitOf(dir)
  if (git?.linked) throw new Error('Duskboard syncs only the main checkout.')
  const planning = name === localName ? local(dir) : optedIn(dir)
  if (!planning || planning.name !== name) throw new Error(`${name} has no Duskboard block.`)
  const tracked = !planning.local && git
  checkOperation(tracked)
  if (!planning.local) await checkIndex(dir, planning.name)
  const { board } = await requester(connection)('/api/plan')
  if (!validBoard(board)) throw new Error("Update Duskboard's server to choose a board for a planning file.")
  replace(planning, claimTodo(planning.text, board), tracked)
  return `${planning.name} now syncs with this board.`
}
