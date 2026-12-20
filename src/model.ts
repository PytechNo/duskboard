export const statuses = ['To do', 'In progress', 'Waiting', 'Done'] as const
export const priorities = ['Urgent', 'High', 'Medium', 'Low'] as const
export const scopes = ['All tasks', 'Today', 'Upcoming', 'Overdue', 'Completed'] as const
export const orders = ['Manual', 'Priority', 'Date', 'Title'] as const
export const groups = ['Status', 'Priority', 'Project'] as const
export const dateFilters = ['Overdue', 'Today', 'Next 7 days', 'Deadline', 'Planned', 'No date'] as const
export const icons = ['box', 'bag', 'game', 'phone', 'clock', 'wrench', 'layers', 'folder', 'code', 'globe', 'book', 'home', 'rocket', 'briefcase', 'heart', 'coffee'] as const
export const colors = ['purple', 'blue', 'pink', 'orange', 'teal', 'indigo', 'green', 'gray'] as const

export type Scope = typeof scopes[number]
export type Status = typeof statuses[number]
export type Priority = typeof priorities[number]
export type Order = typeof orders[number]
export type Group = typeof groups[number]
export type View = 'Board' | 'List' | 'Calendar'
export type DateFilter = typeof dateFilters[number]
// Profiles are separate boards, such as Work and Personal: each project belongs to one.
export type Profile = { id: string; name: string }
export type Project = { id: string; name: string; color: typeof colors[number]; icon: typeof icons[number]; profile: string }
export type Task = {
  id: string
  title: string
  project: string
  status: Status
  priority: Priority
  date: string
  dateKind: 'Deadline' | 'Planned'
  completed: string
  notes: string
  items: { text: string; checked: boolean }[]
  repos: string[]
}
export type Plan = { profiles: Profile[]; projects: Project[]; tasks: Task[]; user: string }
export type Filters = { priority: Priority[]; status: Status[]; project: string[]; date: DateFilter | '' }
export const noFilters: Filters = { priority: [], status: [], project: [], date: '' }
export type Section = { key: string; label: string; tasks: Task[] }

export const uid = () => crypto.randomUUID()
export function dayKey(day = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return [String(day.getFullYear()).padStart(4, '0'), pad(day.getMonth() + 1), pad(day.getDate())].join('-')
}
export const localDate = (date: string) => new Date(date + 'T12:00:00')
export function offset(date: string, days: number) {
  const d = localDate(date)
  d.setDate(d.getDate() + days)
  return dayKey(d)
}
export function monthStart(date: string, delta = 0) {
  const d = localDate(date)
  d.setMonth(d.getMonth() + delta, 1)
  return dayKey(d)
}
export function monthGrid(date: string) {
  const first = monthStart(date)
  const start = (localDate(first).getDay() + 6) % 7
  const count = localDate(offset(monthStart(first, 1), -1)).getDate()
  return Array.from({ length: Math.ceil((count + start) / 7) * 7 }, (_, i) => offset(first, i - start))
}
export const monthName = (date: string) => localDate(date).toLocaleString('en', { month: 'long', year: 'numeric' })
export function shortDate(date: string, today: string, relative = true) {
  if (relative && date === today) return 'Today'
  if (relative && date === offset(today, 1)) return 'Tomorrow'
  return localDate(date).toLocaleString('en', {
    day: 'numeric', month: 'short', year: date.slice(0, 4) !== today.slice(0, 4) ? 'numeric' : undefined,
  })
}
// Boards and lists show finished tasks for two weeks; older ones stay in Completed, the calendar and search.
export const onBoard = (task: Task, today: string) => task.status !== 'Done' || task.completed >= offset(today, -14)
export const overdue = (task: Task, today: string) =>
  task.status !== 'Done' && task.dateKind === 'Deadline' && !!task.date && task.date < today
export const carriedOver = (task: Task, today: string) =>
  task.status !== 'Done' && task.dateKind === 'Planned' && !!task.date && task.date < today

export function inScope(task: Task, scope: string, today: string) {
  switch (scope) {
    case 'All tasks': return true
    // Today keeps what was finished today, whatever its date, so it fills a Done column.
    case 'Today': return task.status === 'Done' ? task.completed === today : task.date === today || carriedOver(task, today)
    case 'Upcoming': return task.status !== 'Done' && task.date > today
    case 'Overdue': return overdue(task, today)
    case 'Completed': return task.status === 'Done'
    default: return task.project === scope
  }
}

function matchesDate(task: Task, date: Filters['date'], today: string) {
  switch (date) {
    case '': return true
    case 'No date': return !task.date
    case 'Overdue': return overdue(task, today)
    case 'Today': return task.date === today
    case 'Next 7 days': return task.date >= today && task.date < offset(today, 7)
    default: return !!task.date && task.dateKind === date
  }
}

const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
export const calendarDate = (t: Task) => t.date || t.completed
export function visibleTasks(plan: Plan, scope: string, today: string, filters: Filters, search: string, order: Order) {
  const query = normalize(search.trim())
  const result = plan.tasks.filter(t => {
    if (!inScope(t, scope, today) || !matchesDate(t, filters.date, today)) return false
    if (filters.project.length && !filters.project.includes(t.project)) return false
    if (filters.status.length && !filters.status.includes(t.status)) return false
    if (filters.priority.length && !filters.priority.includes(t.priority)) return false
    if (!query) return true
    const project = plan.projects.find(p => p.id === t.project)!
    return normalize([t.title, project.name, t.notes, ...t.repos, ...t.items.map(i => i.text)].join(' ')).includes(query)
  })
  if (order === 'Title') result.sort((a, b) => a.title.localeCompare(b.title))
  if (order === 'Priority') result.sort((a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority))
  if (order === 'Date') result.sort((a, b) => (a.date || 'z').localeCompare(b.date || 'z'))
  return result
}

// What one profile's board shows: its projects and their tasks.
export function profileBoard(plan: Plan, profile: string): Plan {
  const projects = plan.projects.filter(p => p.profile === profile)
  return { ...plan, projects, tasks: plan.tasks.filter(t => projects.some(p => p.id === t.project)) }
}

export function sectionsFor(tasks: Task[], projects: Project[], group: Group): Section[] {
  switch (group) {
    case 'Priority': return priorities.map(key => ({ key, label: key, tasks: tasks.filter(t => t.priority === key) }))
    case 'Project': return projects.map(({ id, name }) => ({ key: id, label: name, tasks: tasks.filter(t => t.project === id) }))
    case 'Status': return statuses.map(key => ({ key, label: key, tasks: tasks.filter(t => t.status === key) }))
  }
}

export function setStatus(t: Task, status: Status, today: string): Task {
  return { ...t, status, completed: status === 'Done' ? t.completed || today : '' }
}
export function assignGroup(t: Task, group: Group, key: string, today: string): Task {
  if (group === 'Status') return setStatus(t, key as Status, today)
  if (group === 'Priority') return { ...t, priority: key as Priority }
  return { ...t, project: key }
}

// Manual order is shared between views. Keep hidden tasks in their relative order.
export function moveTask(tasks: Task[], task: Task, before?: string) {
  if (before === task.id) return tasks
  const rest = tasks.filter(t => t.id !== task.id)
  const index = rest.findIndex(t => t.id === before)
  rest.splice(index === -1 ? rest.length : index, 0, task)
  return rest
}

export function newTask(project: string): Task {
  return { id: uid(), title: '', project, status: 'To do', priority: 'Medium', date: '', dateKind: 'Deadline', completed: '', notes: '', items: [], repos: [] }
}

// A new profile's first project. Every profile needs one, so a new profile starts with an Inbox, like a new board.
export const inboxFor = (profile: string): Project => ({ id: uid(), name: 'Inbox', icon: 'folder', color: 'purple', profile })

// A project, with its tasks, in another profile. A profile it leaves without any project gets an empty Inbox, as a new
// profile starts with. The caller checks that the name is free there.
export function moveProject(plan: Plan, id: string, profile: string): { plan: Plan; inbox?: Project } {
  const current = plan.projects.find(p => p.id === id)
  if (!current || current.profile === profile) return { plan }
  const inbox = plan.projects.some(p => p.id !== id && p.profile === current.profile) ? undefined : inboxFor(current.profile)
  const projects = plan.projects.map(p => p === current ? { ...p, profile } : p)
  return { plan: { ...plan, projects: inbox ? [...projects, inbox] : projects }, inbox }
}

export const storageKey = 'workplan.v1'
// A new board: also what the server starts from before anything is saved.
export const blankPlan: Plan = {
  user: 'My workspace',
  profiles: [{ id: 'work', name: 'Work' }],
  projects: [{ id: 'inbox', name: 'Inbox', icon: 'folder', color: 'purple', profile: 'work' }],
  tasks: [],
}

function validDay(s: unknown): s is string {
  return typeof s === 'string' && (s === '' || (/^\d{4}-\d\d-\d\d$/.test(s) && dayKey(localDate(s)) === s))
}

// A repository's id (see repoId) or, for one without a remote, its folder name: no reserved characters or empty or
// dot-only parts.
export const validRepo = (r: unknown): r is string => typeof r === 'string' && r.trim() === r &&
  /^[^\\:*?"<>|,]+$/.test(r) && r.split('/').every(part => part && !/^\.+$/.test(part))
// A repository is named by its git remote, lowercased, without scheme, credentials, port or .git (github.com/owner/name),
// so it matches on every computer whatever its folder. Local remotes (paths, file://) give none.
// shortcut: SSH host aliases (git@github-work:owner/name) aren't resolved from ~/.ssh/config, so such a repo is named
// after the alias; read HostName there if teams use aliases.
export function repoId(remote: string): string | undefined {
  const url = remote.trim()
  const [, host, repo] = url.match(/^(?!file:)[a-z][a-z\d+.-]*:\/\/(?:[^@/]*@)?([^/:]+)(?::\d*)?\/(.+)$/i) // scheme://user@host:port/path
    ?? url.match(/^(?:[^@/\\]+@)?([^/:\\]{2,}):(?!\/)([^\\]+)$/) ?? [] // user@host:path; a drive letter is no host
  const id = host && `${host}/${repo.replace(/\/+$/, '').replace(/\.git$/i, '')}`.toLowerCase()
  return id && validRepo(id) ? id : undefined
}
// A repo renamed or moved, or an old folder name replaced by its id: every task that lists it lists the new one instead.
export function renameRepo(plan: Plan, from: string, to: string): Plan {
  if (!validRepo(to)) throw new Error(`"${to}" isn't a repository id such as github.com/owner/name.`)
  if (!plan.tasks.some(t => t.repos.includes(from))) throw new Error(`No task lists the repo "${from}".`)
  return parsePlan(JSON.stringify({ ...plan, tasks: plan.tasks.map(t => t.repos.includes(from)
    ? { ...t, repos: [...new Set(t.repos.map(r => r === from ? to : r))] } : t) }))
}
// Notes start with the repo ("acme-web #11 · ...") or cite a numbered item in it ("... · acme-web #5.").
export function reposFromNotes(notes: string) {
  const match = notes.match(/^([\w.-]+)(?: #\d+)? · /) ?? notes.match(/\b([A-Za-z][\w.-]*) #\d+/)
  return match ? [match[1]] : []
}

export function parsePlan(text: string): Plan {
  const plan: Plan = JSON.parse(text)
  // Boards saved before tasks had repos get them from their notes.
  if (Array.isArray(plan?.tasks)) for (const t of plan.tasks)
    if (t?.repos === undefined && typeof t?.notes === 'string') t.repos = reposFromNotes(t.notes)
  // Boards saved before profiles existed are one Work profile.
  if (plan && typeof plan === 'object' && (!Array.isArray(plan.profiles) || !plan.profiles.length)) plan.profiles = [{ id: 'work', name: 'Work' }]
  if (Array.isArray(plan?.projects)) for (const p of plan.projects) if (p && p.profile === undefined) p.profile = plan.profiles[0]?.id
  const ids = new Set<string>()
  const profiles = new Set<string>()
  const unique = (id: string) => typeof id === 'string' && /^[a-z0-9-]+$/.test(id) && !ids.has(id) && !!ids.add(id)
  if (typeof plan?.user !== 'string' || !plan.user.trim()
    || !plan.profiles.every(f => typeof f?.id === 'string' && /^[a-z0-9-]+$/.test(f.id) && !profiles.has(f.id) &&
      !!profiles.add(f.id) && typeof f.name === 'string' && f.name.trim())
    || !Array.isArray(plan.projects) || !plan.projects.length || !plan.projects.every(p =>
      unique(p.id) && typeof p.name === 'string' && p.name.trim() && icons.includes(p.icon) && colors.includes(p.color) &&
      profiles.has(p.profile))
    || !plan.profiles.every(f => plan.projects.some(p => p.profile === f.id))
    || !Array.isArray(plan.tasks) || !plan.tasks.every(t =>
      unique(t.id) && plan.projects.some(p => p.id === t.project) && statuses.includes(t.status) &&
      priorities.includes(t.priority) && typeof t.title === 'string' && t.title.trim() && typeof t.notes === 'string' &&
      validDay(t.date) && validDay(t.completed) && (t.status === 'Done') === !!t.completed &&
      ['Planned', 'Deadline'].includes(t.dateKind) && Array.isArray(t.items) &&
      t.items.every(i => typeof i.text === 'string' && typeof i.checked === 'boolean') &&
      Array.isArray(t.repos) && t.repos.every(validRepo))) {
    throw new Error('Invalid Workplan backup')
  }
  return plan
}

export type TaskFields = Partial<Pick<Task, 'title' | 'project' | 'status' | 'priority' | 'date' | 'dateKind' | 'notes' | 'repos'>> &
  { items?: { text: string; checked?: boolean }[] }
export type AgentRequest = { tool: string; args: TaskFields & { id?: string; name?: string; profile?: string } & Partial<Pick<Project, 'icon' | 'color'>> }

// Actions sent by AI assistants through electron/mcp.js. The result is validated like an imported backup.
// They reach every profile; defaultProfile is the token's, used when a name or default is ambiguous. add-token saves
// it as typed, so it may be the profile's name (Work) as well as its id. One that no longer exists means the first.
export function applyAgent(plan: Plan, { tool, args }: AgentRequest, today: string, defaultProfile?: string):
  { plan?: Plan; message?: string; result: unknown } {
  const profile = (plan.profiles.find(f => f.id === defaultProfile)
    ?? plan.profiles.find(f => defaultProfile !== undefined && normalize(f.name) === normalize(defaultProfile)) ?? plan.profiles[0]).id
  const project = (key: string) => {
    const found = plan.projects.filter(p => p.id === key || normalize(p.name) === normalize(key))
    const pick = found.length > 1 ? found.find(p => p.profile === profile) : found[0]
    if (!pick) throw new Error(found.length ? `Several profiles have a project named "${key}": use its id from list_tasks.`
      : `No project "${key}". Projects: ${plan.projects.map(p => p.name).join(', ')}`)
    return pick.id
  }
  const edit = (t: Task): Task => {
    const next = {
      ...t,
      title: args.title?.trim() ?? t.title,
      project: args.project ? project(args.project) : t.project,
      priority: args.priority ?? t.priority,
      date: args.date ?? t.date,
      dateKind: args.dateKind ?? t.dateKind,
      notes: args.notes ?? t.notes,
      items: args.items?.map(i => ({ text: i.text, checked: !!i.checked })) ?? t.items,
      repos: args.repos?.map(r => r.trim()).filter(Boolean) ?? t.repos,
    }
    return args.status ? setStatus(next, args.status, today) : next
  }
  const find = () => {
    const task = plan.tasks.find(t => t.id === args.id)
    if (!task) throw new Error(`No task with id "${args.id}". Use list_tasks to find it.`)
    return task
  }
  const check = (tasks: Task[]) => {
    try { return parsePlan(JSON.stringify({ ...plan, tasks })) }
    catch { throw new Error('Invalid task: it needs a title, dates must be YYYY-MM-DD or empty, and repos must be ids such as github.com/owner/name.') }
  }
  const findProfile = (key: string) => {
    const found = plan.profiles.find(f => f.id === key || normalize(f.name) === normalize(key))
    if (!found) throw new Error(`No profile "${key}". Profiles: ${plan.profiles.map(f => f.name).join(', ')}`)
    return found
  }
  // Names are how AIs find a project, so like the app's project editor, a profile can't have two with the same name.
  const projectName = (inProfile: Profile, except?: string, given = args.name) => {
    const name = given?.trim() ?? ''
    if (!name || name.length > 50) throw new Error('A project name needs 1 to 50 characters.')
    if (plan.projects.some(p => p.id !== except && p.profile === inProfile.id && normalize(p.name) === normalize(name)))
      throw new Error(`The ${inProfile.name} profile already has a project named "${name}".` +
        (args.profile && args.name === undefined ? ' Give this one another name too, with name.' : ''))
    return name
  }
  // The icon and color given, checked against the app's lists, else the project's own.
  const look = (p: Pick<Project, 'icon' | 'color'>) => {
    if (args.icon && !icons.includes(args.icon)) throw new Error(`No icon "${args.icon}". Icons: ${icons.join(', ')}`)
    if (args.color && !colors.includes(args.color)) throw new Error(`No color "${args.color}". Colors: ${colors.join(', ')}`)
    return { icon: args.icon || p.icon, color: args.color || p.color }
  }
  const shown = (p: Project) => ({ id: p.id, name: p.name, profile: plan.profiles.find(f => f.id === p.profile)?.name })
  switch (tool) {
    case 'list_tasks': {
      const id = args.project && project(args.project)
      return { result: {
        projects: plan.projects.map(({ id, name, profile }) => ({ id, name, profile: plan.profiles.find(f => f.id === profile)?.name,
          repos: [...new Set(plan.tasks.filter(t => t.project === id).flatMap(t => t.repos))] })),
        tasks: plan.tasks.filter(t => (!id || t.project === id) && (args.status ? t.status === args.status : t.status !== 'Done')),
      } }
    }
    case 'create_task': {
      // With no project, a task joins other tasks on the same repos, else the first project of the open profile.
      const home = plan.tasks.find(t => t.repos.some(r => args.repos?.includes(r)))?.project
        ?? (plan.projects.find(p => p.profile === profile) ?? plan.projects[0]).id
      const task = edit(newTask(home))
      return { plan: check([task, ...plan.tasks]), message: 'Task created by AI', result: { task } }
    }
    case 'update_task': {
      const current = find()
      const task = edit(current)
      return { plan: check(plan.tasks.map(t => t === current ? task : t)), result: { task },
        message: task.status === 'Done' && current.status !== 'Done' ? 'Task closed by AI' : 'Task updated by AI' }
    }
    case 'delete_task': {
      const current = find()
      return { plan: { ...plan, tasks: plan.tasks.filter(t => t !== current) }, message: 'Task deleted by AI', result: { task: current } }
    }
    // Without an icon or color, new projects get the app's defaults.
    case 'create_project': {
      const home = args.profile ? findProfile(args.profile) : plan.profiles.find(f => f.id === profile)!
      const created: Project = { id: uid(), name: projectName(home), ...look({ icon: 'folder', color: 'purple' }), profile: home.id }
      return { plan: parsePlan(JSON.stringify({ ...plan, projects: [...plan.projects, created] })), message: 'Project created by AI',
        result: { project: shown(created) } }
    }
    // Moving a project takes its tasks along. The token's profile is only a default, so any project can move anywhere.
    case 'update_project': {
      const current = plan.projects.find(p => p.id === project(args.project ?? ''))!
      const from = plan.profiles.find(f => f.id === current.profile)!
      const to = args.profile ? findProfile(args.profile) : from
      const name = args.name === undefined && to === from ? current.name : projectName(to, current.id, args.name ?? current.name)
      const updated = { ...current, ...look(current), name }
      const moved = moveProject({ ...plan, projects: plan.projects.map(p => p === current ? updated : p) }, current.id, to.id)
      return { plan: parsePlan(JSON.stringify(moved.plan)),
        message: to !== from ? 'Project moved by AI' : name !== current.name ? 'Project renamed by AI' : 'Project updated by AI',
        result: { project: shown({ ...updated, profile: to.id }),
          ...(moved.inbox && { note: `${from.name} had no other project, so it now has an empty Inbox: every profile needs one.` }) } }
    }
    // Like a new profile in the app, it starts with an Inbox project, since every profile needs one.
    case 'create_profile': {
      const name = args.name?.trim() ?? ''
      if (!name || name.length > 40) throw new Error('A profile name needs 1 to 40 characters.')
      if (plan.profiles.some(f => normalize(f.name) === normalize(name))) throw new Error(`There is already a profile named "${name}".`)
      const created: Profile = { id: uid(), name }
      const inbox = inboxFor(created.id)
      return { plan: parsePlan(JSON.stringify({ ...plan, profiles: [...plan.profiles, created], projects: [...plan.projects, inbox] })),
        message: 'Profile created by AI', result: { profile: created, project: { id: inbox.id, name: inbox.name, profile: name } } }
    }
    default: throw new Error('Unknown action: ' + tool)
  }
}

type Item = Task['items'][number]

// Existing checklists (and their Markdown comments) have no item IDs. Match the nth
// occurrence of each label independently, including when other labels move.
function checklistEntries(items: Item[], label = (text: string) => text) {
  const counts = new Map<string, number>()
  const entries = new Map<string, Item>()
  for (const item of items) {
    const text = label(item.text)
    const index = counts.get(text) ?? 0
    counts.set(text, index + 1)
    entries.set(`${index}:${text}`, item)
  }
  return entries
}

// The editor and wire diff keep the original text. Markdown stores hashed labels
// in its baseline, so it supplies the same hash for both current checklists.
export function mergeChecklist(base: Item[], current: Item[], edited: Item[], label?: (text: string) => string) {
  const conflicts: string[] = []
  if (!label && JSON.stringify(current) === JSON.stringify(base)) return { items: edited, conflicts }
  const original = checklistEntries(base)
  const incoming = checklistEntries(edited, label)
  const merged: [string, Item][] = []
  for (const [key, item] of checklistEntries(current, label)) {
    const change = incoming.get(key)
    const was = original.get(key)
    if (change) {
      const checked = was?.checked === item.checked ? change.checked : item.checked
      merged.push([key, { ...item, checked }])
    } else if (!was || item.checked !== was.checked) {
      merged.push([key, item])
      if (was) conflicts.push(`removed "${item.text}"`)
    }
  }
  // Insert new items after the preceding surviving entry. A concurrent deletion
  // stays deleted, with a conflict note if the incoming edit ticked that item.
  let at = 0
  for (const [key, item] of incoming) {
    const found = merged.findIndex(([id]) => id === key)
    const was = original.get(key)
    if (found >= 0) at = found + 1
    else if (!was) merged.splice(at++, 0, [key, item])
    else if (was.checked !== item.checked) conflicts.push(`${item.checked ? 'ticked' : 'unticked'} "${item.text}"`)
  }
  return { items: merged.map(([, item]) => item), conflicts }
}

export type TaskChange = { task: string; title: string; repos: string[]; summary: string }
// What one save changed on each task that has repos, so their planning files can be brought in line with the board.
// Tasks from boards saved before repos existed come without them: those are taken from the notes, not logged as a change.
export function taskChanges(before: (Omit<Task, 'repos'> & { repos?: string[] })[], after: Task[], projects: Project[]): TaskChange[] {
  const name = (id: string) => projects.find(p => p.id === id)?.name ?? id
  const when = (t: { date: string; dateKind: string }) => t.date ? `${t.dateKind} ${t.date}` : ''
  const old = new Map(before.map(t => [t.id, t]))
  const changes: TaskChange[] = []
  const add = (t: { id: string; title: string }, repos: string[], parts: string[]) => {
    if (parts.length && repos.length) changes.push({ task: t.id, title: t.title, repos: [...new Set(repos)], summary: parts.join('; ') })
  }
  for (const t of after) {
    const b = old.get(t.id)
    old.delete(t.id)
    if (!b) {
      add(t, t.repos, [`Created in ${name(t.project)}: ${[t.status, t.priority, when(t)].filter(Boolean).join(', ')}`])
      continue
    }
    const parts: string[] = []
    const field = (label: string, from: string, to: string) => { if (from !== to) parts.push(`${label}: ${from || 'none'} → ${to || 'none'}`) }
    field('Title', b.title, t.title)
    field('Project', name(b.project), name(t.project))
    field('Status', b.status, t.status)
    field('Priority', b.priority, t.priority)
    field('Date', when(b), when(t))
    if (b.notes !== t.notes) parts.push(`Notes now: "${t.notes}"`)
    const was = checklistEntries(b.items)
    for (const [key, i] of checklistEntries(t.items)) {
      const prior = was.get(key)?.checked
      was.delete(key)
      if (prior === undefined) parts.push(`Added item "${i.text}"${i.checked ? ' (ticked)' : ''}`)
      else if (prior !== i.checked) parts.push(`${i.checked ? 'Ticked' : 'Unticked'} "${i.text}"`)
    }
    for (const { text } of was.values()) parts.push(`Removed item "${text}"`)
    if (b.repos) field('Repos', b.repos.join(', '), t.repos.join(', '))
    add(t, [...(b.repos ?? []), ...t.repos], parts)
  }
  for (const b of old.values()) add(b, b.repos ?? reposFromNotes(b.notes), [`Deleted (was ${b.status})`])
  return changes
}

// What one change did to the board: rows added, removed or changed (changed fields only), and the new order when rows
// were added or moved. Applied to a board that others changed meanwhile, it keeps their work.
type Row = { id: string }
export type RowsDiff<T extends Row> = { added: T[]; changed: (Partial<T> & Row)[]; removed: string[]; order?: string[]; moved?: boolean }
export type PlanDiff = {
  user?: string; profiles: RowsDiff<Profile>; projects: RowsDiff<Project>; tasks: RowsDiff<Task>
  itemBases?: Pick<Task, 'id' | 'items'>[]
}

function rowsDiff<T extends Row>(before: T[], after: T[]): RowsDiff<T> {
  const old = new Map(before.map(r => [r.id, r as T & Record<string, unknown>]))
  const now = new Set(after.map(r => r.id))
  const changed = after.flatMap(r => {
    const b = old.get(r.id)
    const a = r as T & Record<string, unknown>
    const keys = b ? [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(k => JSON.stringify(b[k]) !== JSON.stringify(a[k])) : []
    return keys.length ? [Object.fromEntries([['id', r.id], ...keys.map(k => [k, a[k]])]) as Partial<T> & Row] : []
  })
  const added = after.filter(r => !old.has(r.id))
  const kept = (rows: T[]) => JSON.stringify(rows.filter(r => old.has(r.id) && now.has(r.id)).map(r => r.id))
  const moved = kept(before) !== kept(after)
  return { added, changed, removed: before.filter(r => !now.has(r.id)).map(r => r.id),
    ...(added.length || moved ? { order: after.map(r => r.id), moved } : {}) }
}
export function planDiff(before: Plan, after: Plan): PlanDiff {
  const tasks = rowsDiff(before.tasks, after.tasks)
  const checklists = new Set(tasks.changed.filter(t => t.items).map(t => t.id))
  const diff: PlanDiff = {
    user: before.user === after.user ? undefined : after.user,
    profiles: rowsDiff(before.profiles, after.profiles),
    projects: rowsDiff(before.projects, after.projects),
    tasks,
  }
  // A planning file can change another tick between pressing Save and the server applying the diff.
  if (checklists.size) diff.itemBases = before.tasks.filter(t => checklists.has(t.id)).map(({ id, items }) => ({ id, items }))
  return diff
}

function applyRows<T extends Row>(rows: T[], diff: RowsDiff<T>): T[] {
  const removed = new Set(diff.removed)
  const changed = new Map(diff.changed.map(r => [r.id, r]))
  const added = new Map(diff.added.map(r => [r.id, r]))
  // A row someone else deleted stays deleted, even if this change edited it.
  let result = rows.filter(r => !removed.has(r.id))
    .map(r => changed.has(r.id) || added.has(r.id) ? { ...r, ...changed.get(r.id), ...added.get(r.id) } : r)
  const order = diff.order
  if (!order) return result
  const ids = new Set(result.map(r => r.id))
  if (diff.moved) {
    // The sender's rows take the sender's order, in the places they hold; rows it didn't know about stay put.
    const byId = new Map(result.map(r => [r.id, r]))
    const known = order.filter(id => ids.has(id))
    const sender = new Set(known)
    let i = 0
    result = result.map(r => sender.has(r.id) ? byId.get(known[i++])! : r)
  }
  // New rows go after the row that precedes them in the sender's order, else first, so new tasks stay on top.
  let prev: string | undefined
  for (const id of order) {
    const row = added.get(id)
    if (row && !ids.has(id)) {
      result.splice(prev === undefined ? 0 : result.findIndex(r => r.id === prev) + 1, 0, row)
      ids.add(id)
    }
    if (ids.has(id)) prev = id
  }
  return result
}
export function applyDiff(plan: Plan, diff: PlanDiff): Plan {
  const profiles = applyRows(plan.profiles, diff.profiles)
  // Projects and tasks go with a profile or project someone else deleted meanwhile.
  const projects = applyRows(plan.projects, diff.projects).filter(p => profiles.some(f => f.id === p.profile))
  let changes = diff.tasks
  if (diff.itemBases?.length) {
    const bases = new Map(diff.itemBases.map(t => [t.id, t.items]))
    const current = new Map(plan.tasks.map(t => [t.id, t.items]))
    const changed = changes.changed.map(t => {
      const base = bases.get(t.id)
      const items = current.get(t.id)
      if (!base || !items || !t.items) return t
      return { ...t, items: mergeChecklist(base, items, t.items).items }
    })
    changes = { ...changes, changed }
  }
  const tasks = applyRows(plan.tasks, changes).filter(t => projects.some(p => p.id === t.project))
  return { ...plan, user: diff.user ?? plan.user, profiles, projects, tasks }
}

// A task as a Markdown file, for dragging out of the desktop app into a chat, folder or email.
export function taskMarkdown(t: Task, project: string, repoPath: (repo: string) => string) {
  return [
    '# ' + t.title, '',
    '- Project: ' + project,
    '- Status: ' + t.status + (t.status === 'Done' && t.completed ? ` (completed ${t.completed})` : ''),
    '- Priority: ' + t.priority,
    t.date ? `- ${t.dateKind}: ${t.date}` : '- No date',
    ...t.repos.map(r => `- Repo: ${r} (${repoPath(r)})`),
    `- Duskboard task id: ${t.id} (the duskboard MCP tools can update it)`,
    ...(t.notes.trim() ? ['', '## Notes', '', t.notes.trim()] : []),
    ...(t.items.length ? ['', '## Checklist', '', ...t.items.map(i => `- [${i.checked ? 'x' : ' '}] ${i.text}`)] : []),
  ].join('\n') + '\n'
}
// The task's title as a Windows-safe file name.
export const taskFileName = (title: string) =>
  (title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'Task') + '.md'
