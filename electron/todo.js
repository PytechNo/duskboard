// Reconcile the single opted-in block in each local repository.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { dayKey } from '../src/model.ts'
import { blockOwner, claimTodo, parseTodo, syncTodo, validBoard } from '../src/todo.ts'
import { gitDirs } from './repos.js'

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
  const { stdout } = await run('git', ['ls-files', '--unmerged', '--', name],
    { cwd: dir, windowsHide: true, timeout: 5000 }).catch(error => { if (error.code === 'ENOENT') return {}; throw error })
  if (stdout) throw new Error(`Resolve the Git conflict in ${name} and stage the resolution to resume sync.`)
}

// What Git leaves in a checkout's own Git folder while an operation is unfinished. Until then the planning file may
// hold an older commit's block: sync must not read it as new edits, rewrite it, or acknowledge drift.
const operations = [['MERGE_HEAD', 'merge'], ['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'],
  ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert'], ['sequencer', 'cherry-pick or revert'], ['BISECT_LOG', 'bisect']]

// A failure, so the desktop app and the MCP server retry, and sync resumes by itself once Git is done.
function checkOperation(git) {
  const operation = git && operations.find(([file]) => existsSync(path.join(git.dir, file)))
  if (operation) throw new Error(`Sync is paused until the ${operation[1]} in progress finishes.`)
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
    return response.json()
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

// Returns what changed, what failed (to retry), and claims: blocks that may be another board's, waiting for the person
// to choose this board for them (claimBlock). Blocks that belong to another board are left alone without a word.
export async function syncTodos(connection, repos, today = dayKey()) {
  const request = requester(connection)
  const log = async (tool, args) => {
    const reply = await request('/agent', { tool, args })
    if ('error' in reply) throw new Error(reply.error)
    return reply.value
  }
  // An edit's reply is the next snapshot, without the board's id: keep the id from the first read.
  let snapshot, board
  const load = async () => {
    // Read the log first so every change we acknowledge is represented in the board snapshot.
    const { changes } = await log('repo_changes', {})
    const value = { ...await request('/api/plan'), changes }
    if (validBoard(value.board)) board = value.board
    return value
  }
  const messages = []
  const failures = []
  const claims = []
  for (const repo of repos) {
    try {
      const git = gitOf(repo.path)
      if (git?.linked) continue
      const planning = optedIn(repo.path)
      if (!planning) continue
      const { name, file, text } = planning
      checkOperation(git)
      await checkIndex(repo.path, name)
      snapshot ??= await load()
      const block = parseTodo(text)
      // A server from before boards had ids: its blocks sync as before, and a bound block waits for an update.
      if (!board && block.board) throw new Error(`Update Duskboard's server: ${name} names its board, and this server doesn't name itself.`)
      const owner = board && blockOwner(block, board, new Set(snapshot.plan.tasks.map(task => task.id)))
      if (owner === 'other') continue
      if (owner === 'unclear') { claims.push({ path: repo.path, file: name, message: unclear(repo.path, name) }); continue }
      const tasksForRepo = plan => plan.tasks.filter(task => task.repos.some(repoName => repo.names.includes(repoName)))
      let result, changes
      for (let attempt = 0; attempt < 3; attempt++) {
        snapshot ??= await load()
        changes = snapshot.changes.filter(change => repo.names.includes(change.repo))
        result = syncTodo(text, tasksForRepo(snapshot.plan), today, board)
        if (!result.edits.length) break
        if (read(file) !== text) throw new Error(`${name} changed during sync. Retrying shortly.`)
        checkOperation(git)
        try {
          const saved = await request('/api/planning-edits', {
            version: snapshot.version, file: name.toLowerCase() === 'todo.md' ? 'TODO.md' : 'PLAN.md', edits: result.edits,
          })
          snapshot = saved
          changes = saved.changes.filter(change => repo.names.includes(change.repo))
          messages.push(`Applied ${result.edits.length === 1 ? 'a change' : result.edits.length + ' changes'} from ${name} to the board.`)
          // Keep the conflict notes from the merge that produced these edits.
          result = { ...result, text: syncTodo(result.text, tasksForRepo(saved.plan), today, board).text }
          break
        } catch (error) {
          snapshot = undefined
          if (error.status !== 409 || attempt === 2) throw error
        }
      }
      if (read(file) !== text) throw new Error(`${name} changed during sync. Retrying shortly.`)
      if (result.text !== text) {
        replace(planning, result.text, git)
        messages.push(`Duskboard updated ${file}.`)
      }
      if (result.conflicts.length) messages.push(`${file}: kept the board's version and recorded the conflict in the block.`)
      if (changes.length) {
        checkOperation(git)
        await log('mark_synced', { ids: changes.map(c => c.id) })
        if (snapshot) snapshot.changes = snapshot.changes.filter(c => !changes.includes(c))
      }
    } catch (error) {
      failures.push(`${repo.path}: ${error.message}`)
    }
  }
  return { messages, failures, claims }
}

// The person chose the signed-in board for a block that syncTodos listed as a claim. Only its opening line changes, with
// the same checks as a sync. The next sync then drops the tasks that aren't on this board and writes this board's.
export async function claimBlock(connection, dir) {
  const git = gitOf(dir)
  if (git?.linked) throw new Error('Duskboard syncs only the main checkout.')
  const planning = optedIn(dir)
  if (!planning) throw new Error('This repository has no Duskboard block.')
  checkOperation(git)
  await checkIndex(dir, planning.name)
  const { board } = await requester(connection)('/api/plan')
  if (!validBoard(board)) throw new Error("Update Duskboard's server to choose a board for a planning file.")
  replace(planning, claimTodo(planning.text, board), git)
  return `${planning.name} now syncs with this board.`
}
