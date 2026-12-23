// MCP server (stdio) that lets AI assistants read and change tasks and projects on Duskboard's server (server/index.js).
import { existsSync, readFileSync, readdirSync, watchFile } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { registerTools } from '../server/tools.js'
import { movedTo } from './moved.js'
import { chooseRoots, linkedWorktree, localRepos, repoAt, roots } from './repos.js'
import { localFile, localName, syncTodos } from './todo.js'

// The desktop app's Settings → Manage AI assistants saves the board's address and a token in its own folder.
const saved = process.env.DUSKBOARD_CONNECTION || path.join(process.platform === 'darwin'
  ? path.join(os.homedir(), 'Library', 'Application Support') : process.env.APPDATA || path.join(os.homedir(), '.config'),
'Duskboard', 'connection.json')
// Read at each call, so connecting needs no restart. DUSKBOARD_SERVER and DUSKBOARD_TOKEN, when set, come first.
function connection() {
  if (process.env.DUSKBOARD_TOKEN) return { address: process.env.DUSKBOARD_SERVER, token: process.env.DUSKBOARD_TOKEN }
  try { const { server, token } = JSON.parse(readFileSync(saved, 'utf8')); return { address: server, token } } catch { return {} }
}
// The folders chosen on the app's Repos page are saved there too.
chooseRoots(() => { try { return JSON.parse(readFileSync(saved, 'utf8')).folders } catch { return undefined } })
// Where a board that moved for good went (moved.js), until the desktop app saves its new address. A redirect followed
// by fetch would leave the token behind, so calls go straight to the new address.
const moves = new Map()
const at = address => moves.get(address) ?? address
// Codex and Claude Code start MCP servers in the session's folder. When inside a repo, default new tasks to it.
const current = repoAt(process.cwd())
const here = current?.id
// Its opted-in planning block is kept in step with the board when the server starts and after each tool call (electron/todo.js).
// Not in a linked worktree: its branch would carry the rewrites. Tasks may list the repo by its id or, from before ids,
// by its folder name.
const worktree = !!current && linkedWorktree(current.path)
const local = localRepos()
const own = current && !worktree && { path: current.path,
  names: [current.id, ...[...local].filter(([name, dir]) => name !== current.id && dir === local.get(current.id)).map(([name]) => name)] }
let syncing = Promise.resolve()
const syncTodo = () => syncing = syncing.then(async () => {
  const { address, token } = connection()
  if (!own || !address || !token) return ''
  const { messages, failures, claims } = await syncTodos({ address: at(address), token }, [own])
  return [...messages, ...failures, ...claims.map(claim => claim.message)].join(' ')
})
void syncTodo()

const server = new McpServer({ name: 'duskboard', version: '1.0.0' }, {
  debouncedNotificationMethods: ['notifications/tools/list_changed'],
  instructions: `Duskboard is the user's task board across all their projects. Each task lists the repositories it concerns \
by id: the git remote, lowercased, without scheme or .git, such as github.com/owner/name, or the folder name for a repo \
without a remote. Results give each repository's local path and its top-level Markdown files (such as TODO.md \
or PLAN.md), which hold the detailed plans: read them before working on a task. A repo marked missing isn't in a folder \
Duskboard looks in on this computer (${roots().join(', ')}, or the session's own repo). A result that gives an old folder \
name an id means tasks still list the folder name: call rename_repo to replace it. Duskboard keeps a repository's tasks \
in a block between <!-- duskboard:start --> and <!-- duskboard:end --> lines. list_tasks gives planningFiles, where \
this board keeps them: 'local' means ${localName} in the user's own clone, which Git ignores and Duskboard creates \
itself (it shows among the repo's files); 'tracked' means a block in the repo's committed TODO.md or PLAN.md. \
Duskboard syncs task titles, statuses and checklist items inside a block. Write planning prose outside the block. \
Its first sync names the board in the opening line. A block of another board is left alone, and one with tasks from \
another board waits for the user to choose in the desktop app: don't edit that line. \
Use the board tools to create tasks. The desktop app syncs while open` + (worktree ? '.' : ', and this server also \
syncs its session\'s own repository when it starts and after each tool call.') + ` Sync pauses while Git is in the \
middle of a merge, rebase, cherry-pick, revert or bisect. repo_changes lists changes waiting to be reflected in a \
repo's planning block. Duskboard acknowledges those changes after syncing the block.` + (worktree
      ? ` This session works in a linked Git worktree, which Duskboard never syncs, so a block here may be out of date \
and the branch never carries board changes. Don't add markers or edit a block here: use the board tools.`
      : ` When planningFiles is 'tracked', or missing, and a repository you work in has tasks but neither TODO.md nor \
PLAN.md has the block, add the two marker lines to its TODO.md, creating the file if there is none, so its tasks sync \
there. When it is 'local', add no markers to tracked files unless the user asks: everyone's commits would carry the \
board's changes.`) +
    (here ? ` This session is working in the ${here} repository, so new tasks default to it.` : ''),
})

// Where each repo named in a result lives, and the planning files at its top level.
function repositories(value) {
  const names = [value.task, ...(value.tasks ?? []), ...(value.projects ?? [])].flatMap(item => item?.repos ?? [])
    .concat((value.changes ?? []).map(change => change.repo))
  const local = localRepos()
  if (current) local.set(current.id, current.path)
  return Object.fromEntries([...new Set(names)].map(name => {
    const dir = local.get(name)
    if (!dir) return [name, { missing: true }]
    // A name without a slash may be a folder name from before ids: give its id, to rename it.
    const id = !name.includes('/') && repoAt(dir).id
    // Search tools skip files Git ignores, so the clone's own planning file is listed by name.
    try {
      const files = readdirSync(dir).filter(file => /\.md$/i.test(file))
      if (existsSync(localFile(dir))) files.push(localName)
      return [name, { path: dir, files, ...(id && id !== name && { id }) }]
    }
    catch { return [name, { path: dir, missing: true }] }
  }))
}

async function send(tool, args) {
  let reply
  const { address, token } = connection()
  if (!address || !token) reply = { error: "Duskboard isn't connected on this computer. Ask the user to open the Duskboard " +
    'desktop app, then Settings → Manage AI assistants.' }
  else try {
    const call = url => fetch(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ tool, args }) })
    const url = new URL('/agent', at(address))
    let response = await call(url)
    const to = movedTo(url, response)
    if (to) {
      moves.set(address, to)
      response = await call(new URL('/agent', to))
    }
    reply = response.status === 401 ? { error: "Duskboard refused this computer's token. Ask the user to connect again: " +
      'Settings → Manage AI assistants in the desktop app.' }
      : await response.json().catch(() => ({ error: `Duskboard's server answered ${response.status}.` }))
  } catch (error) {
    reply = { error: "Duskboard's server did not answer: " + error.message }
  }
  const result = 'error' in reply
    ? { isError: true, content: [{ type: 'text', text: reply.error }] }
    : { content: [{ type: 'text', text: JSON.stringify({ ...reply.value, repositories: repositories(reply.value) }, null, 2) }] }
  const synced = await syncTodo()
  if (synced) result.content.push({ type: 'text', text: synced })
  return result
}

const tools = registerTools(server, send, { here })

// Removing shared access leaves the launch commands in place. Stop advertising unusable
// local copies when the web tools return. A manual install with no board configured can
// still call a tool to get setup instructions.
if (!process.env.DUSKBOARD_TOKEN) {
  function refreshAccess() {
    const { address, token } = connection()
    const enabled = !address || !!token
    for (const tool of tools) if (tool.enabled !== enabled) tool.update({ enabled })
  }
  watchFile(saved, { persistent: false, interval: 2500 }, refreshAccess)
  refreshAccess()
}

await server.connect(new StdioServerTransport())
