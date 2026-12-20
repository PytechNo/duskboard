import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyAgent, applyDiff, assignGroup, carriedOver, inboxFor, inScope, monthGrid, moveProject, moveTask, newTask, noFilters, offset, onBoard, overdue, parsePlan,
  planDiff, profileBoard, renameRepo, repoId, reposFromNotes, sectionsFor, setStatus, taskChanges, taskFileName, taskMarkdown, visibleTasks,
  type Plan, type Profile, type Project, type Task,
} from '../src/model'
import { initialPlan } from '../src/seed'

const today = '2026-12-12'
const { tasks, projects } = initialPlan
const planned = tasks[0]
const port = tasks.find(t => t.id === 'port')!

test('only unfinished deadlines go overdue, even when planned work slips', () => {
  assert.equal(overdue(planned, offset(today, 1)), false)
  assert.equal(overdue(port, today), true)
  assert.equal(overdue(port, port.date), false)
  assert.equal(inScope(planned, 'Today', today), true)
  assert.equal(inScope(planned, 'Upcoming', offset(today, -1)), true)
  const done = setStatus(port, 'Done', today)
  assert.equal(overdue(done, today), false)
  assert.equal(done.completed, today)
  assert.deepEqual(setStatus(done, port.status, today), port)
})

test('unfinished planned tasks from past days carry over into Today', () => {
  const later = offset(today, 3)
  assert.equal(carriedOver(planned, today), false)
  assert.equal(carriedOver(planned, later), true)
  assert.equal(inScope(planned, 'Today', later), true)
  // Finished, undated and deadline tasks don't: a missed deadline is in Overdue.
  for (const task of [setStatus(planned, 'Done', today), { ...planned, date: '' }, port]) {
    assert.equal(carriedOver(task, later), false)
    assert.equal(inScope(task, 'Today', later), false)
  }
})

test('Today keeps tasks finished today, whatever their date, and drops them the next day', () => {
  for (const task of [planned, port, { ...planned, date: '' }]) {
    const done = setStatus(task, 'Done', today)
    assert.equal(inScope(done, 'Today', today), true)
    assert.equal(inScope(done, 'Today', offset(today, 1)), false)
  }
  assert.equal(inScope(setStatus(planned, 'Done', offset(today, -1)), 'Today', today), false)
})

test('calendar uses complete Monday-start local weeks across leap years and DST', () => {
  const days = monthGrid('2024-02-14')
  assert.equal(days[0], '2024-01-29')
  assert.ok(days.includes('2024-02-29'))
  assert.equal(days.at(-1), '2024-03-03')
  assert.equal(offset('2026-03-08', 1), '2026-03-09')
  assert.equal(offset('2026-11-01', 1), '2026-11-02')
  assert.equal(offset('2026-12-31', 1), '2027-01-01')
})

test('search, dates, projects and priorities combine without changing the manual order', () => {
  const result = visibleTasks(initialPlan, 'All tasks', today, { ...noFilters, date: 'Deadline', priority: ['Urgent'] }, 'telecable', 'Priority')
  assert.deepEqual(result, [port])
  const sorted = visibleTasks(initialPlan, 'All tasks', today, noFilters, '', 'Date')
  assert.equal(sorted[0], port)
  assert.equal(tasks[0], planned)
  assert.equal(visibleTasks(initialPlan, 'erp', today, noFilters, '#15', 'Manual')[0].id, 'refund')
})

test('regrouping and manual moves preserve all tasks', () => {
  const updated = assignGroup(planned, 'Project', 'ani', today)
  const after = moveTask(tasks, updated, port.id)
  assert.equal(after[after.indexOf(port) - 1], updated)
  assert.equal(after.length, tasks.length)
  assert.equal(updated.project, 'ani')
  assert.equal(planned.project, 'erp')
  for (const group of ['Project', 'Status', 'Priority'] as const) {
    assert.equal(sectionsFor(after, projects, group).flatMap(s => s.tasks).length, tasks.length)
  }
})

test('backup round trips and rejects broken project links, dates, and duplicate IDs', () => {
  assert.deepEqual(parsePlan(JSON.stringify(initialPlan)), initialPlan)
  for (const change of [{ project: 'missing' }, { id: port.id }, { date: '2026-02-30' }, { items: [{}] }]) {
    assert.throws(() => parsePlan(JSON.stringify({ ...initialPlan, tasks: [{ ...planned, ...change }, port] })))
  }
})

test('AI actions create, close and reject bad tasks without touching the rest of the board', () => {
  const plan = initialPlan
  const created = applyAgent(plan, { tool: 'create_task', args: { title: ' Call Télécâble ', project: projects[1].name.toUpperCase(), date: '2026-12-15' } }, today)
  const task = created.plan!.tasks[0]
  assert.equal(task.title, 'Call Télécâble')
  assert.equal(task.project, projects[1].id)
  assert.equal(created.plan!.tasks.length, tasks.length + 1)
  const closed = applyAgent(created.plan!, { tool: 'update_task', args: { id: task.id, status: 'Done' } }, today)
  assert.equal(closed.message, 'Task closed by AI')
  assert.deepEqual(closed.plan!.tasks[0], { ...task, status: 'Done', completed: today })
  assert.deepEqual(closed.plan!.tasks.slice(1), tasks)
  const open = applyAgent(closed.plan!, { tool: 'list_tasks', args: {} }, today).result as { tasks: { id: string }[] }
  assert.ok(!open.tasks.some(t => t.id === task.id))
  assert.throws(() => applyAgent(plan, { tool: 'create_task', args: { title: 'x', date: '2026-13-01' } }, today), /YYYY-MM-DD/)
  assert.throws(() => applyAgent(plan, { tool: 'create_task', args: { title: 'x', project: 'Nope' } }, today), /No project "Nope"/)
  assert.throws(() => applyAgent(plan, { tool: 'update_task', args: { id: 'missing' } }, today), /No task/)
  const deleted = applyAgent(closed.plan!, { tool: 'delete_task', args: { id: task.id } }, today)
  assert.equal(deleted.message, 'Task deleted by AI')
  assert.deepEqual(deleted.plan!.tasks, tasks)
  assert.throws(() => applyAgent(plan, { tool: 'delete_task', args: { id: task.id } }, today), /No task/)
})

test('AI actions create and rename projects, each name once per profile', () => {
  const act = (plan: Plan, tool: string, args: object) => applyAgent(plan, { tool, args }, today)
  const created = act(initialPlan, 'create_project', { name: ' Garden ' })
  const garden = created.plan!.projects.at(-1)!
  assert.deepEqual({ ...garden, id: '' }, { id: '', name: 'Garden', icon: 'folder', color: 'purple', profile: 'work' })
  assert.deepEqual(created.result, { project: { id: garden.id, name: 'Garden', profile: 'Work' } })
  assert.equal(created.message, 'Project created by AI')
  assert.deepEqual(created.plan!.tasks, tasks)
  assert.equal((act(created.plan!, 'create_task', { title: 'Plant', project: 'garden' }).result as { task: Task }).task.project, garden.id)

  const renamed = act(created.plan!, 'update_project', { project: 'Garden', name: 'Backyard' })
  assert.deepEqual(renamed.plan!.projects.at(-1), { ...garden, name: 'Backyard' })
  assert.equal(renamed.message, 'Project renamed by AI')
  assert.equal(act(created.plan!, 'update_project', { project: garden.id, name: 'GARDEN' }).plan!.projects.at(-1)!.name, 'GARDEN')

  // Icon and color, when given, come from the app's lists; only the fields given change.
  const styled = act(initialPlan, 'create_project', { name: 'Garden', icon: 'home', color: 'green' }).plan!.projects.at(-1)!
  assert.deepEqual([styled.icon, styled.color], ['home', 'green'])
  const restyled = act(created.plan!, 'update_project', { project: 'Garden', icon: 'heart' })
  assert.deepEqual(restyled.plan!.projects.at(-1), { ...garden, icon: 'heart' })
  assert.equal(restyled.message, 'Project updated by AI')
  assert.throws(() => act(initialPlan, 'create_project', { name: 'Garden', icon: 'tree' }), /No icon "tree"/)
  assert.throws(() => act(created.plan!, 'update_project', { project: 'Garden', color: 'red' }), /No color "red"/)

  assert.throws(() => act(initialPlan, 'create_project', { name: projects[0].name.toLowerCase() }), /already has a project named/)
  assert.throws(() => act(created.plan!, 'update_project', { project: 'Garden', name: projects[0].name }), /already has a project named/)
  assert.throws(() => act(initialPlan, 'create_project', { name: '  ' }), /1 to 50 characters/)
  assert.throws(() => act(initialPlan, 'create_project', { name: 'x'.repeat(51) }), /1 to 50 characters/)
  assert.throws(() => act(initialPlan, 'create_project', { name: 'Garden', profile: 'Nope' }), /No profile "Nope"/)
  assert.throws(() => act(initialPlan, 'update_project', { project: 'Nope', name: 'x' }), /No project "Nope"/)
})

test('AI actions create profiles and move projects between them, with their tasks', () => {
  type Result = { profile: Profile; project: { id: string; name: string; profile: string }; note?: string }
  const act = (plan: Plan, tool: string, args: object, profile?: string) => {
    const out = applyAgent(plan, { tool, args }, today, profile)
    return { ...out, result: out.result as Result }
  }
  // A new profile starts with an Inbox project, as in the app.
  const created = act(initialPlan, 'create_profile', { name: ' Personal ' })
  const personal = created.plan!.profiles.at(-1)!
  const inbox = created.plan!.projects.at(-1)!
  assert.equal(personal.name, 'Personal')
  assert.deepEqual({ ...inbox, id: '' }, { id: '', name: 'Inbox', icon: 'folder', color: 'purple', profile: personal.id })
  assert.deepEqual(created.result, { profile: personal, project: { id: inbox.id, name: 'Inbox', profile: 'Personal' } })
  assert.equal(created.message, 'Profile created by AI')
  assert.deepEqual(created.plan!.tasks, tasks)
  assert.throws(() => act(created.plan!, 'create_profile', { name: 'PERSONAL' }), /already a profile named "PERSONAL"/)
  assert.throws(() => act(initialPlan, 'create_profile', { name: ' ' }), /1 to 40 characters/)
  assert.throws(() => act(initialPlan, 'create_profile', { name: 'x'.repeat(41) }), /1 to 40 characters/)

  // A project moves by the profile's name or id, and its tasks go with it.
  const voip = projects.find(p => p.name === 'VoIP')!
  const moved = act(created.plan!, 'update_project', { project: 'VoIP', profile: 'personal' })
  assert.equal(moved.message, 'Project moved by AI')
  assert.deepEqual(moved.result, { project: { id: voip.id, name: 'VoIP', profile: 'Personal' } })
  assert.deepEqual(moved.plan!.tasks, tasks)
  assert.deepEqual(profileBoard(moved.plan!, personal.id).projects.map(p => p.name), ['VoIP', 'Inbox'])
  assert.deepEqual(profileBoard(moved.plan!, personal.id).tasks.map(t => t.id), tasks.filter(t => t.project === voip.id).map(t => t.id))
  assert.deepEqual(act(created.plan!, 'update_project', { project: voip.id, profile: personal.id }).plan, moved.plan)
  // Only the fields given change: icon, color and name stay, or change in the same call.
  const renamed = act(created.plan!, 'update_project', { project: 'VoIP', profile: 'Personal', name: 'Phones', color: 'green' })
  assert.deepEqual(renamed.plan!.projects.find(p => p.id === voip.id), { ...voip, name: 'Phones', color: 'green', profile: personal.id })
  assert.equal(renamed.message, 'Project moved by AI')
  // Its own profile: nothing moves.
  assert.deepEqual(act(created.plan!, 'update_project', { project: 'VoIP', profile: 'Work' }).plan!.projects, created.plan!.projects)

  // A profile can't have two projects with the same name: a move into one is refused unless it renames the project too.
  assert.throws(() => act(moved.plan!, 'update_project', { project: 'Inbox', profile: 'Work', name: 'harbor erp' }),
    /The Work profile already has a project named "harbor erp"\.$/)
  const clash = { ...created.plan!, projects: created.plan!.projects.map(p => p === inbox ? { ...p, name: 'VoIP' } : p) }
  assert.throws(() => act(clash, 'update_project', { project: voip.id, profile: 'Personal' }),
    /The Personal profile already has a project named "VoIP"\. Give this one another name too, with name\./)
  assert.equal(act(clash, 'update_project', { project: voip.id, profile: 'Personal', name: 'Phones' }).message, 'Project moved by AI')
  assert.throws(() => act(created.plan!, 'update_project', { project: 'VoIP', profile: 'Nope' }), /No profile "Nope"\. Profiles: Work, Personal/)

  // Every profile needs a project: the last one moved out leaves an empty Inbox behind, which the AI is told about.
  const back = act(moved.plan!, 'update_project', { project: 'Inbox', profile: 'Work' })
  const emptied = act(back.plan!, 'update_project', { project: 'VoIP', profile: 'Work', name: 'Phones' })
  const left = emptied.plan!.projects.filter(p => p.profile === personal.id)
  assert.deepEqual(left.map(p => ({ ...p, id: '' })), [{ id: '', name: 'Inbox', icon: 'folder', color: 'purple', profile: personal.id }])
  assert.equal(emptied.result.note, 'Personal had no other project, so it now has an empty Inbox: every profile needs one.')
  assert.equal(back.result.note, undefined)
  // Undo is the change's reverse, Inbox and all.
  assert.deepEqual(applyDiff(emptied.plan!, planDiff(emptied.plan!, back.plan!)), back.plan)

  // A token made for one profile reaches every profile: its profile is only the default, so it can move any project.
  assert.equal(act(created.plan!, 'update_project', { project: 'Harbor ERP', profile: 'Personal' }, personal.id).message, 'Project moved by AI')
  assert.equal(act(created.plan!, 'create_profile', { name: 'Side' }, personal.id).plan!.profiles.length, 3)
})

test('a project moved by hand takes its tasks, and leaves an Inbox in a profile it empties', () => {
  const plan = { ...initialPlan, profiles: [...initialPlan.profiles, { id: 'home', name: 'Home' }],
    projects: [...projects, { id: 'house', name: 'House', icon: 'home' as const, color: 'teal' as const, profile: 'home' }] }
  assert.equal(moveProject(plan, 'erp', 'work').plan, plan)
  const there = moveProject(plan, 'erp', 'home')
  assert.equal(there.inbox, undefined)
  assert.deepEqual(there.plan.projects.find(p => p.id === 'erp')!.profile, 'home')
  assert.deepEqual(parsePlan(JSON.stringify(there.plan)), there.plan)
  const emptied = moveProject(plan, 'house', 'work')
  assert.deepEqual(emptied.plan.projects.filter(p => p.profile === 'home'), [emptied.inbox])
  assert.deepEqual(parsePlan(JSON.stringify(emptied.plan)), emptied.plan)
  assert.equal(inboxFor('home').name, 'Inbox')
})

test('boards keep finished tasks for two weeks', () => {
  const done = (days: number) => setStatus(planned, 'Done', offset(today, -days))
  assert.equal(onBoard(planned, today), true)
  assert.equal(onBoard(done(0), today), true)
  assert.equal(onBoard(done(14), today), true)
  assert.equal(onBoard(done(15), today), false)
})

test('repos come from the notes of boards saved before they existed, and must be ids or folder names', () => {
  assert.deepEqual(reposFromNotes('HARBOR-WEB #11 · Requested Nov 17.'), ['HARBOR-WEB'])
  assert.deepEqual(reposFromNotes('Harbor Supply · HARBOR-WEB #5. Sync from the phone.'), ['HARBOR-WEB'])
  assert.deepEqual(reposFromNotes('Replaced by HARBOR-LEDGER. Archived on GitHub.'), [])
  const old = { ...initialPlan, tasks: tasks.map(({ repos: _, ...t }) => t) }
  assert.deepEqual(parsePlan(JSON.stringify(old)).tasks.map(t => t.repos), tasks.map(t => t.repos))
  assert.deepEqual(parsePlan(JSON.stringify(initialPlan)), initialPlan)
  for (const repos of [['..'], ['a//b'], ['/a'], ['a/..'], ['C:'], ['a\\b'], [' x']])
    assert.throws(() => parsePlan(JSON.stringify({ ...initialPlan, tasks: [{ ...tasks[0], repos }] })), repos[0])
  assert.doesNotThrow(() => parsePlan(JSON.stringify({ ...initialPlan, tasks: [{ ...tasks[0], repos: ['github.com/o/app'] }] })))
  const created = applyAgent(initialPlan, { tool: 'create_task', args: { title: 'x', project: 'erp', repos: [' HARBOR-APP '] } }, today)
  assert.deepEqual(created.plan!.tasks[0].repos, ['HARBOR-APP'])
  const { projects: listed } = applyAgent(created.plan!, { tool: 'list_tasks', args: {} }, today).result as { projects: { id: string; repos: string[] }[] }
  assert.deepEqual(listed.find(p => p.id === 'erp')!.repos.sort(), ['HARBOR-APP', 'HARBOR-LEDGER', 'HARBOR-WEB'])
})

test('repos are named by their git remote, the same on every computer, and renaming one moves its tasks', () => {
  for (const url of ['https://github.com/Example/Duskboard.git', 'git@github.com:Example/Duskboard.git', 'github.com:example/duskboard',
    'ssh://git@github.com:22/Example/Duskboard', 'https://user:secret@github.com/Example/Duskboard/'])
    assert.equal(repoId(url), 'github.com/example/duskboard', url)
  assert.equal(repoId('https://dev.azure.com/org/proj/_git/app'), 'dev.azure.com/org/proj/_git/app')
  for (const local of ['/srv/git/app.git', 'C:\\repos\\app', 'C:/repos/app', 'file:///srv/app.git', '../app', ''])
    assert.equal(repoId(local), undefined, local)

  // An old folder name moves to its id on every task that lists it, without listing it twice.
  const both = { ...initialPlan, tasks: [{ ...tasks[0], repos: ['HARBOR-WEB', 'github.com/o/harbor-web'] }, ...tasks.slice(1)] }
  const moved = renameRepo(both, 'HARBOR-WEB', 'github.com/o/harbor-web')
  assert.deepEqual(moved.tasks[0].repos, ['github.com/o/harbor-web'])
  assert.ok(tasks.filter(t => t.repos.includes('HARBOR-WEB')).length > 1)
  assert.ok(moved.tasks.every(t => !t.repos.includes('HARBOR-WEB')))
  assert.throws(() => renameRepo(moved, 'HARBOR-WEB', 'github.com/o/harbor-web'), /No task lists the repo "HARBOR-WEB"/)
  assert.throws(() => renameRepo(both, 'HARBOR-WEB', 'C:\\harbor-web'), /isn't a repository id/)
})

test('each save logs what changed on tasks with repos, once per task', () => {
  const before = { ...planned, id: 'a', title: 'Port the number', project: 'voip', status: 'In progress' as const,
    priority: 'Urgent' as const, date: '2026-12-04', dateKind: 'Deadline' as const, completed: '', notes: 'Due Dec 4.',
    items: [{ text: 'Request', checked: true }, { text: 'Confirm', checked: false }, { text: 'Old step', checked: false }],
    repos: ['VOIP'] }
  const after = { ...before, status: 'Waiting' as const, priority: 'Low' as const, date: '', notes: 'Ported Dec 2.',
    items: [{ text: 'Request', checked: true }, { text: 'Confirm', checked: true }, { text: 'Call Télécâble', checked: false }],
    repos: ['VOIP', 'Extra'] }
  assert.deepEqual(taskChanges([before], [before], projects), [])
  assert.deepEqual(taskChanges([before], [after], projects), [{ task: 'a', title: 'Port the number', repos: ['VOIP', 'Extra'],
    summary: 'Status: In progress → Waiting; Priority: Urgent → Low; Date: Deadline 2026-12-04 → none; Notes now: "Ported Dec 2."; ' +
      'Ticked "Confirm"; Added item "Call Télécâble"; Removed item "Old step"; Repos: VOIP → VOIP, Extra' }])
  // Moving a task to another repo logs it for both, so the old one can drop it too.
  assert.deepEqual(taskChanges([before], [{ ...before, repos: ['Other'] }], projects)[0].repos, ['VOIP', 'Other'])
  assert.deepEqual(taskChanges([], [before, { ...before, id: 'b', repos: [] }], projects).map(c => c.summary),
    ['Created in VoIP: In progress, Urgent, Deadline 2026-12-04'])
  assert.deepEqual(taskChanges([before], [], projects).map(c => c.summary), ['Deleted (was In progress)'])
  // A board saved before repos existed: the repos now read from the notes are not a change.
  const { repos: _, ...old } = { ...before, notes: 'VOIP · Due Dec 4.' }
  assert.deepEqual(taskChanges([old], [{ ...before, notes: old.notes, status: 'Waiting' }], projects),
    [{ task: 'a', title: 'Port the number', repos: ['VOIP'], summary: 'Status: In progress → Waiting' }])
})

test('a task dragged out of the app becomes a Markdown file named after it', () => {
  const task = { ...port, title: 'Port: the "main" number?', status: 'Waiting' as const, priority: 'Low' as const, date: '',
    notes: 'Ported Dec 2.\n', items: [{ text: 'Confirm the port', checked: true }, { text: 'Test 9-1-1', checked: false }], repos: ['VOIP'] }
  assert.equal(taskMarkdown(task, 'VoIP', r => 'C:\\GitHub\\' + r), [
    '# Port: the "main" number?', '', '- Project: VoIP', '- Status: Waiting', '- Priority: Low', '- No date',
    '- Repo: VOIP (C:\\GitHub\\VOIP)', `- Duskboard task id: ${port.id} (the duskboard MCP tools can update it)`,
    '', '## Notes', '', 'Ported Dec 2.', '', '## Checklist', '', '- [x] Confirm the port', '- [ ] Test 9-1-1', '',
  ].join('\n'))
  assert.equal(taskFileName(task.title), 'Port the main number.md')
  assert.equal(taskFileName(' .. '), 'Task.md')
})

test('profiles split the board, and AI actions reach every profile', () => {
  // A board from before profiles is one Work profile.
  const { profiles: _, ...old } = initialPlan
  const migrated = parsePlan(JSON.stringify({ ...old, projects: projects.map(({ profile: _, ...p }) => p) }))
  assert.deepEqual(migrated.profiles, [{ id: 'work', name: 'Work' }])
  assert.ok(migrated.projects.every(p => p.profile === 'work'))

  const plan = {
    ...initialPlan,
    profiles: [...initialPlan.profiles, { id: 'home', name: 'Personal' }],
    projects: [...projects, { id: 'side', name: 'Harbor ERP', icon: 'rocket' as const, color: 'teal' as const, profile: 'home' }],
    tasks: [...tasks, { ...port, id: 'mine', project: 'side', repos: ['my-shop'] }],
  }
  assert.deepEqual(profileBoard(plan, 'home').tasks.map(t => t.id), ['mine'])
  assert.equal(profileBoard(plan, 'work').tasks.length, tasks.length)
  assert.throws(() => parsePlan(JSON.stringify({ ...plan, profiles: [...plan.profiles, { id: 'empty', name: 'Empty' }] })))
  assert.throws(() => parsePlan(JSON.stringify({ ...plan, projects: [...plan.projects, { ...plan.projects[0], id: 'x', profile: 'nope' }] })))

  const create = (args: object, profile: string) =>
    (applyAgent(plan, { tool: 'create_task', args: { title: 'New', ...args } }, today, profile).result as { task: Task }).task.project
  assert.equal(create({ repos: ['my-shop'] }, 'work'), 'side')
  assert.equal(create({}, 'home'), 'side')
  assert.equal(create({}, 'work'), projects[0].id)
  // add-token saves the profile as typed: its name works as well as its id, and one that's gone means the first.
  assert.equal(create({}, 'Personal'), 'side')
  assert.equal(create({}, 'personal'), 'side')
  assert.equal(create({}, 'Gone'), projects[0].id)
  // Two profiles have a "Harbor ERP" project: the open profile's wins.
  assert.equal(create({ project: 'Harbor ERP' }, 'home'), 'side')
  assert.equal(create({ project: 'Harbor ERP' }, 'Personal'), 'side')
  assert.equal(create({ project: 'Harbor ERP' }, 'work'), 'erp')
  const listed = applyAgent(plan, { tool: 'list_tasks', args: {} }, today).result as { projects: { id: string; profile: string }[] }
  assert.equal(listed.projects.find(p => p.id === 'side')!.profile, 'Personal')
})

const edit = (plan: Plan, id: string, fields: Partial<Task>): Plan =>
  ({ ...plan, tasks: plan.tasks.map(t => t.id === id ? { ...t, ...fields } : t) })

test('a change sent as a diff rebuilds the same board, and its reverse undoes it', () => {
  const base = initialPlan
  const house: Project = { id: 'house', name: 'House', icon: 'home', color: 'teal', profile: 'home' }
  for (const after of [
    edit(base, port.id, { title: 'Renamed', items: [] }),
    { ...base, tasks: [{ ...newTask(port.project), title: 'New' }, ...base.tasks] },
    { ...base, tasks: base.tasks.filter(t => t !== port) },
    { ...base, tasks: moveTask(base.tasks, port, planned.id) },
    { ...base, user: 'Someone', profiles: [...base.profiles, { id: 'home', name: 'Home' }], projects: [...base.projects, house] },
  ]) {
    assert.deepEqual(applyDiff(base, planDiff(base, after)), after)
    assert.deepEqual(applyDiff(after, planDiff(after, base)), base)
  }
  const unchanged = planDiff(base, base)
  assert.deepEqual([unchanged.tasks, unchanged.user], [{ added: [], changed: [], removed: [] }, undefined])
})

test('checklist changes in flight and Undo merge separate ticks, even for repeated labels', () => {
  const items = ['Review', 'Review'].map(text => ({ text, checked: false }))
  const task = { ...port, items, repos: ['app'] }
  const base = { ...initialPlan, tasks: [task] }
  const mine = edit(base, task.id, { items: [{ ...items[0], checked: true }, items[1]] })
  const theirs = edit(base, task.id, { items: [items[0], { ...items[1], checked: true }, { text: 'New', checked: false }] })
  const merged = applyDiff(theirs, JSON.parse(JSON.stringify(planDiff(base, mine))))
  assert.deepEqual(merged.tasks[0].items.map(i => i.checked), [true, true, false])
  assert.deepEqual(applyDiff(merged, planDiff(mine, base)), theirs)
  assert.deepEqual(taskChanges(base.tasks, base.tasks, projects), [])
  assert.equal(taskChanges(base.tasks, mine.tasks, projects)[0].summary, 'Ticked "Review"')
})

test('two people changing the board at once keep each other\'s work', () => {
  const base = initialPlan
  const other = tasks.find(t => t !== port && t !== planned)!
  const retitle = planDiff(base, edit(base, port.id, { title: 'Port confirmed' }))
  const both = applyDiff(applyDiff(base, retitle), planDiff(base, edit(base, port.id, { priority: 'Low' })))
  assert.deepEqual(both.tasks.find(t => t.id === port.id), { ...port, title: 'Port confirmed', priority: 'Low' })

  // A task deleted while someone edits it stays deleted.
  const deleted = applyDiff(base, planDiff(base, { ...base, tasks: base.tasks.filter(t => t !== port) }))
  assert.equal(applyDiff(deleted, retitle).tasks.some(t => t.id === port.id), false)

  // A move and a new task, in either order: the new task stays on top and the move still happens.
  const add = planDiff(base, { ...base, tasks: [{ ...newTask(port.project), title: 'Added meanwhile' }, ...base.tasks] })
  const move = planDiff(base, { ...base, tasks: moveTask(base.tasks, port, planned.id) })
  for (const merged of [applyDiff(applyDiff(base, add), move), applyDiff(applyDiff(base, move), add)]) {
    assert.deepEqual(merged.tasks.slice(0, 3).map(t => t.title), ['Added meanwhile', port.title, planned.title])
    assert.equal(merged.tasks.length, base.tasks.length + 1)
  }

  // Undo after someone else's change reverses only your own.
  const mine = edit(base, port.id, { title: 'Mine' })
  const theirs = applyDiff(mine, planDiff(base, edit(base, other.id, { title: 'Theirs' })))
  const undone = applyDiff(theirs, planDiff(mine, base))
  assert.deepEqual([undone.tasks.find(t => t.id === port.id)!.title, undone.tasks.find(t => t.id === other.id)!.title], [port.title, 'Theirs'])

  // A project deleted meanwhile takes the tasks others added to it, so the board stays valid.
  const extra: Project = { id: 'extra', name: 'Extra', icon: 'box', color: 'blue', profile: 'work' }
  const withExtra = { ...base, projects: [...base.projects, extra] }
  const addThere = planDiff(withExtra, { ...withExtra, tasks: [{ ...newTask('extra'), title: 'In extra' }, ...withExtra.tasks] })
  const merged = applyDiff(applyDiff(withExtra, planDiff(withExtra, base)), addThere)
  assert.deepEqual(parsePlan(JSON.stringify(merged)), base)
})
