// Reconcile the single opted-in block in each local repository.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { dayKey } from '../src/model.ts'
import { parseTodo, syncTodo } from '../src/todo.ts'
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

export async function syncTodos({ address, token, cookie, fetch: send = fetch }, repos, today = dayKey()) {
  const request = async (route, body) => {
    const response = await send(new URL(route, address), {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { ...(token && { authorization: 'Bearer ' + token }), ...(cookie && { cookie }),
        ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    })
    if (!response.ok) throw Object.assign(new Error(`Duskboard's server answered ${response.status}.`), { status: response.status })
    return response.json()
  }
  const log = async (tool, args) => {
    const reply = await request('/agent', { tool, args })
    if ('error' in reply) throw new Error(reply.error)
    return reply.value
  }
  let snapshot
  const load = async () => {
    // Read the log first so every change we acknowledge is represented in the board snapshot.
    const { changes } = await log('repo_changes', {})
    return { ...await request('/api/plan'), changes }
  }
  const messages = []
  const failures = []
  for (const repo of repos) {
    try {
      // Without a readable Git folder, the conflict-marker check is all there is.
      let git
      try { git = gitDirs(repo.path) } catch { /* not a Git checkout */ }
      if (git?.linked) continue
      const files = planningFiles(repo.path).map(name => {
        const file = path.join(repo.path, name)
        return { name, file, text: read(file) }
      }).filter(({ text }) => text !== undefined && parseTodo(text))
      if (!files.length) continue
      if (files.length > 1) throw new Error('Keep the Duskboard markers in either TODO.md or PLAN.md.')
      const { name, file, text } = files[0]
      checkOperation(git)
      await checkIndex(repo.path, name)
      const tasksForRepo = plan => plan.tasks.filter(task => task.repos.some(repoName => repo.names.includes(repoName)))
      let result, changes
      for (let attempt = 0; attempt < 3; attempt++) {
        snapshot ??= await load()
        changes = snapshot.changes.filter(change => repo.names.includes(change.repo))
        result = syncTodo(text, tasksForRepo(snapshot.plan), today)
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
          result = { ...result, text: syncTodo(result.text, tasksForRepo(saved.plan), today).text }
          break
        } catch (error) {
          snapshot = undefined
          if (error.status !== 409 || attempt === 2) throw error
        }
      }
      if (read(file) !== text) throw new Error(`${name} changed during sync. Retrying shortly.`)
      if (result.text !== text) {
        const temp = file + '.' + randomUUID() + '.duskboard'
        try {
          writeFileSync(temp, result.text, { flag: 'wx' })
          if (read(file) !== text) throw new Error(`${name} changed during sync. Retrying shortly.`)
          checkOperation(git)
          renameSync(temp, file)
        } finally { rmSync(temp, { force: true }) }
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
  return { messages, failures }
}
