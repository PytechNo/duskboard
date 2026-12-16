// MCP server (stdio) that lets AI assistants read and change tasks and projects on Duskboard's server (server/index.js).
import { readFileSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { colors, icons, priorities, statuses } from '../src/model.ts'
import { localRepos, repoAt, roots } from './repos.js'
import { syncTodos } from './todo.js'

// The desktop app's Settings → Connect AI assistants saves the board's address and a token in its own folder.
const saved = process.env.DUSKBOARD_CONNECTION || path.join(process.platform === 'darwin'
  ? path.join(os.homedir(), 'Library', 'Application Support') : process.env.APPDATA || path.join(os.homedir(), '.config'),
'Duskboard', 'connection.json')
// Read at each call, so connecting needs no restart. DUSKBOARD_SERVER and DUSKBOARD_TOKEN, when set, come first.
function connection() {
  if (process.env.DUSKBOARD_TOKEN) return { address: process.env.DUSKBOARD_SERVER, token: process.env.DUSKBOARD_TOKEN }
  try { const { server, token } = JSON.parse(readFileSync(saved, 'utf8')); return { address: server, token } } catch { return {} }
}
// Claude Code starts MCP servers in the session's folder: when that is inside a repo, it's the default for new tasks.
const current = repoAt(process.cwd())
const here = current?.id
// Its opted-in planning block is kept in step with the board when the server starts and after each tool call (electron/todo.js).
// Tasks may list the repo by its id or, from before ids, by its folder name.
const local = localRepos()
const own = current && { path: current.path,
  names: [current.id, ...[...local].filter(([name, dir]) => name !== current.id && dir === local.get(current.id)).map(([name]) => name)] }
let syncing = Promise.resolve()
const syncTodo = () => syncing = syncing.then(async () => {
  const { address, token } = connection()
  if (!own || !address || !token) return ''
  const { messages, failures } = await syncTodos({ address, token }, [own])
  return [...messages, ...failures].join(' ')
})
void syncTodo()
const repoIds = 'Repository ids: the git remote, lowercased, without scheme or .git, such as github.com/owner/name'

const server = new McpServer({ name: 'duskboard', version: '1.0.0' }, {
  instructions: `Duskboard is the user's task board across all their projects. Each task lists the repositories it concerns \
by id: the git remote, lowercased, without scheme or .git, such as github.com/owner/name, or the folder name for a repo \
without a remote. Results give each repository's local path and its top-level Markdown files (such as TODO.md \
or PLAN.md), which hold the detailed plans: read them before working on a task. A repo marked missing isn't in a folder \
Duskboard looks in on this computer (${roots().join(', ')}, or the session's own repo). A result that gives an old folder \
name an id means tasks still list the folder name: call rename_repo to replace it. Each repository can opt in to \
sync by adding <!-- duskboard:start --> and <!-- duskboard:end --> on separate lines in either TODO.md or PLAN.md. \
Duskboard syncs task titles, statuses and checklist items inside that block. Write planning prose outside the block. \
Use the board tools to create tasks. The desktop app syncs while open, and this server also syncs its session's own \
repository when it starts and after each tool call. repo_changes lists changes waiting to be reflected in a repo's \
planning block. Duskboard acknowledges those changes after syncing the block. When a repository you work in has \
tasks but neither file has the block, add the two marker lines to its TODO.md, creating the file if there is none, so \
its tasks sync there.` +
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
    try { return [name, { path: dir, files: readdirSync(dir).filter(file => /\.md$/i.test(file)), ...(id && id !== name && { id }) }] }
    catch { return [name, { path: dir, missing: true }] }
  }))
}

async function send(tool, args) {
  let reply
  const { address, token } = connection()
  if (!address || !token) reply = { error: "Duskboard isn't connected on this computer. Ask the user to open the Duskboard " +
    'desktop app, then Settings → Connect AI assistants.' }
  else try {
    const response = await fetch(new URL('/agent', address), { method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ tool, args }) })
    reply = response.status === 401 ? { error: "Duskboard refused this computer's token. Ask the user to connect again: " +
      'Settings → Connect AI assistants in the desktop app.' }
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

const project = z.string().describe('Project name or id. If profiles share a project name, use the id')
const fields = {
  title: z.string(),
  project: project.optional(),
  status: z.enum(statuses).optional().describe('Done closes the task'),
  priority: z.enum(priorities).optional(),
  date: z.string().optional().describe('YYYY-MM-DD, or empty to clear'),
  dateKind: z.enum(['Deadline', 'Planned']).optional().describe('Deadline: due by then. Planned: the day to work on it'),
  notes: z.string().optional(),
  repos: z.array(z.string()).optional().describe(`${repoIds}. Replaces the list`),
  items: z.array(z.object({ text: z.string(), checked: z.boolean().optional() })).optional()
    .describe('Checklist; replaces the existing one'),
}

server.registerTool('list_tasks', {
  description: 'List Duskboard projects and tasks across every profile (separate boards, such as Work and Personal); ' +
    'each project names its profile. Without a status, lists unfinished tasks.',
  inputSchema: { project: project.optional(), status: z.enum(statuses).optional() },
  annotations: { readOnlyHint: true },
}, args => send('list_tasks', args))

server.registerTool('create_task', {
  description: "Create a Duskboard task. Duskboard adds it to each opted-in planning block. " +
    "Without a project, it joins the project of other tasks on the same repos, else the first project of the token's profile." +
    (here ? ` Without repos, it is linked to ${here}, the repository this session works in.` : ''),
  inputSchema: fields,
}, args => send('create_task', { ...args, repos: args.repos ?? (here ? [here] : undefined) }))

server.registerTool('update_task', {
  description: 'Change a Duskboard task. Only the fields given change. Set status to Done to close it.',
  inputSchema: { id: z.string().describe('Task id from list_tasks'), ...fields, title: fields.title.optional() },
  annotations: { idempotentHint: true },
}, args => send('update_task', args))

server.registerTool('delete_task', {
  description: 'Delete a Duskboard task. Prefer update_task with status Done for finished work. The user can undo it in the app.',
  inputSchema: { id: z.string().describe('Task id from list_tasks') },
  annotations: { destructiveHint: true },
}, args => send('delete_task', args))

const look = { icon: z.enum(icons).optional(), color: z.enum(colors).optional() }

server.registerTool('create_project', {
  description: "Create a Duskboard project in a profile, by default the token's. Without an icon or color it gets the app's " +
    'defaults, folder and purple.',
  inputSchema: { name: z.string(), profile: z.string().optional().describe('Profile name or id, such as Work or Personal'), ...look },
}, args => send('create_project', args))

server.registerTool('update_project', {
  description: 'Rename a Duskboard project or change its icon or color. Only the fields given change. ' +
    'Names are unique within a profile.',
  inputSchema: { project, name: z.string().optional().describe('The new name'), ...look },
  annotations: { idempotentHint: true },
}, args => send('update_project', args))

server.registerTool('repo_changes', {
  description: "Task changes made on the board that a repository's planning block may not reflect yet, oldest first. " +
    'Without repo, lists every repository.',
  inputSchema: { repo: z.string().optional().describe('Repository id, such as github.com/owner/name') },
  annotations: { readOnlyHint: true },
}, args => send('repo_changes', args))

server.registerTool('rename_repo', {
  description: 'Give a repository a new id on every task and in its change log, logging no task change: when it was ' +
    'renamed or moved, or when a result gives an old folder name its id.',
  inputSchema: { from: z.string().describe('The id tasks list now'), to: z.string().describe(`The new id. ${repoIds}`) },
}, args => send('rename_repo', args))

server.registerTool('mark_synced', {
  description: "Mark repo_changes entries as handled once the repository's planning files match them.",
  inputSchema: { ids: z.array(z.number().int()).describe('Ids from repo_changes') },
  annotations: { idempotentHint: true },
}, args => send('mark_synced', args))

await server.connect(new StdioServerTransport())
