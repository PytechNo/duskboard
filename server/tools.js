// The MCP tools, shared by the desktop app's stdio server (electron/mcp.js) and the server's /mcp endpoint (server/mcp.js).
// Each one calls send(tool, args), which answers the way POST /agent does.
// Every tool says whether it only reads, and if not, whether it can remove or overwrite something the user wrote
// (destructive). Claude's connector directory requires both.
import { z } from 'zod'
import { colors, icons, priorities, statuses } from '../src/model.ts'

// Claude Desktop can assign a different server ID to every account connector.
// Keep the HTTP tool prefix stable so Claude Code can hide just the web tools.
export const webToolPrefix = 'duskboard_web_'
export const readOnlyTools = ['list_tasks', 'repo_changes']
const repoIds = 'Repository ids: the git remote, lowercased, without scheme or .git, such as github.com/owner/name'
const reads = { readOnlyHint: true, openWorldHint: false }
const adds = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
const overwrites = { readOnlyHint: false, destructiveHint: true, openWorldHint: false }

// here: the repository the session works in, the default for new tasks.
export function registerTools(server, send, { here, prefix = '' } = {}) {
  // Only the MCP names change. The board API and its read-only checks use the original names.
  const tools = []
  const register = (name, definition, prepare = args => args) => {
    tools.push(server.registerTool(prefix + name, definition, args => send(name, prepare(args))))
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
  const look = { icon: z.enum(icons).optional(), color: z.enum(colors).optional() }
  const profile = z.string().describe('Profile name or id, such as Work or Personal')

  register('list_tasks', {
    title: 'List tasks',
    description: 'List Duskboard projects and tasks across every profile (separate boards, such as Work and Personal); ' +
      "each project names its profile. Without a status, lists unfinished tasks. planningFiles says where repos keep the board's " +
      "tasks: 'local', a .duskboard/TODO.md in each clone that Git ignores, or 'tracked', a block in the repo's TODO.md or PLAN.md.",
    inputSchema: { project: project.optional(), status: z.enum(statuses).optional() },
    annotations: reads,
  })

  register('create_task', {
    title: 'Create task',
    description: 'Create a Duskboard task. Duskboard adds it to each opted-in planning block. ' +
      "Without a project, it joins the project of other tasks on the same repos, else the first project of the token's profile." +
      (here ? ` Without repos, it is linked to ${here}, the repository this session works in.` : ''),
    inputSchema: fields,
    annotations: adds,
  }, args => ({ ...args, repos: args.repos ?? (here ? [here] : undefined) }))

  register('update_task', {
    title: 'Update task',
    description: 'Change a Duskboard task. Only the fields given change. Set status to Done to close it.',
    inputSchema: { id: z.string().describe(`Task id from ${prefix}list_tasks`), ...fields, title: fields.title.optional() },
    annotations: { ...overwrites, idempotentHint: true },
  })

  register('delete_task', {
    title: 'Delete task',
    description: `Delete a Duskboard task. Prefer ${prefix}update_task with status Done for finished work. The user can undo it in the app.`,
    inputSchema: { id: z.string().describe(`Task id from ${prefix}list_tasks`) },
    annotations: overwrites,
  })

  register('create_project', {
    title: 'Create project',
    description: "Create a Duskboard project in a profile, by default the token's. Without an icon or color it gets the app's " +
      'defaults, folder and purple.',
    inputSchema: { name: z.string(), profile: profile.optional(), ...look },
    annotations: adds,
  })

  register('update_project', {
    title: 'Update project',
    description: 'Rename a Duskboard project, change its icon or color, or move it to another profile with all its tasks. ' +
      'Only the fields given change. Names are unique within a profile. A profile left without projects gets an empty ' +
      'Inbox, since every profile needs one.',
    inputSchema: { project, name: z.string().optional().describe('The new name'),
      profile: profile.optional().describe('Profile name or id to move the project to, such as Work or Personal'), ...look },
    annotations: { ...overwrites, idempotentHint: true },
  })

  register('create_profile', {
    title: 'Create profile',
    description: 'Create a Duskboard profile: a separate board, such as Work or Personal, with its own projects. Like a ' +
      `new profile in the app, it starts with an Inbox project. Move projects into it with ${prefix}update_project.`,
    inputSchema: { name: z.string().describe('A name no other profile has') },
    annotations: adds,
  })

  register('repo_changes', {
    title: 'Repo changes',
    description: "Task changes made on the board that a repository's planning block may not reflect yet, oldest first. " +
      'Without repo, lists every repository.',
    inputSchema: { repo: z.string().optional().describe('Repository id, such as github.com/owner/name') },
    annotations: reads,
  })

  register('rename_repo', {
    title: 'Rename repo',
    description: 'Give a repository a new id on every task and in its change log, logging no task change: when it was ' +
      'renamed or moved, or when a result gives an old folder name its id.',
    inputSchema: { from: z.string().describe('The id tasks list now'), to: z.string().describe(`The new id. ${repoIds}`) },
    annotations: overwrites,
  })

  register('mark_synced', {
    title: 'Mark synced',
    description: `Mark ${prefix}repo_changes entries as handled once the repository's planning files match them.`,
    inputSchema: { ids: z.array(z.number().int()).describe(`Ids from ${prefix}repo_changes`) },
    annotations: { ...adds, idempotentHint: true },
  })
  return tools
}
