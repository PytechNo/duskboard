import { useContext, useEffect, useRef, useState } from 'react'
import { HostedContext, workspaceHeaders } from './Hosted'
import { Download, FolderGit2, PanelLeft, Pencil, Plus, RefreshCw, SearchX, X } from 'lucide-react'
import {
  applyDiff, assignGroup, dayKey, groups, inboxFor, mergeChecklist, moveProject, newTask, noFilters, offset, onBoard, orders, parsePlan, planDiff, profileBoard, scopes, sectionsFor, setStatus,
  storageKey, uid, visibleTasks, type Filters, type Group, type Order, type Plan, type PlanDiff, type Profile, type Project, type Scope, type Task, type View,
} from './model'
import { ProfileEditor, ProjectEditor, Settings, TaskEditor, exportPlan } from './Editors'
import { Board, CalendarView, ListView, TaskContext } from './Views'
import { Sidebar, SearchBox, Toolbar } from './Navigation'
import { hasRepos, RepoActions, ReposPage, reposScope, useRepos } from './Repos'
import { ProjectIcon, build, desktopError, server, type PlanningClaim } from './ui'

// From the server, the board was loaded before the page started (main.tsx).
function readStorage(initialPlan: Plan) {
  if (server) return { plan: initialPlan, error: false }
  try {
    const text = localStorage.getItem(storageKey)
    return { plan: text === null ? initialPlan : parsePlan(text), error: false }
  } catch {
    return { plan: initialPlan, error: true }
  }
}

// What the sidebar can open besides a project.
const isPage = (scope: string) => scopes.includes(scope as Scope) || scope === reposScope && server && hasRepos()

const mobileQuery = window.matchMedia('(max-width: 980px)')
// The profile open in the app is a setting of this window, not part of the board.
const profileKey = 'duskboard.profile'
// What the window shows, handed to the page that replaces it after a deploy so the board comes back as it was. That page
// is a new build, so it keeps only the values it still knows.
const viewKey = 'duskboard.view'
// The build this window last reloaded for by itself: a page still older after that waits for the Reload button.
const reloadedKey = 'duskboard.reloaded-for'
function takeView() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(viewKey) ?? '{}') ?? {}
    sessionStorage.removeItem(viewKey)
    const text = (value: unknown) => typeof value === 'string' ? value : undefined
    const filters = Object.fromEntries(Object.entries(noFilters).map(([key, empty]) => {
      const value = saved.filters?.[key]
      return [key, typeof value === typeof empty && Array.isArray(value) === Array.isArray(empty) ? value : empty]
    })) as Filters
    return { scope: text(saved.scope), search: text(saved.search) ?? '', filters,
      month: /^\d{4}-\d\d-\d\d$/.test(saved.month) ? saved.month as string : undefined,
      view: (['Board', 'List', 'Calendar'] as const).find(v => v === saved.view),
      group: groups.find(g => g === saved.group), order: orders.find(o => o === saved.order) }
  } catch { return undefined }
}

export function Workspace({ startingPlan, preview = false, version = 0 }: { startingPlan: Plan; preview?: boolean; version?: number }) {
  const hosted = useContext(HostedContext)
  const [initial] = useState(() => preview ? { plan: startingPlan, error: false } : readStorage(startingPlan))
  const [plan, setPlan] = useState(initial.plan)
  // AI actions can arrive back to back before React re-renders, so each builds on the last committed plan.
  const latest = useRef(plan)
  latest.current = plan
  // The server's version of the board shown here: older updates arriving late are ignored.
  const shown = useRef(version)
  const [storageError, setStorageError] = useState(initial.error)
  const [today, setToday] = useState(dayKey())
  const [restored] = useState(() => server && !preview ? takeView() : undefined)
  const [scope, setScope] = useState(() => restored?.scope &&
    (isPage(restored.scope) || initial.plan.projects.some(p => p.id === restored.scope)) ? restored.scope : 'All tasks')
  const [view, setView] = useState<View>(restored?.view ?? 'Board')
  const [group, setGroup] = useState<Group>(restored?.group ?? 'Status')
  const [order, setOrder] = useState<Order>(restored?.order ?? 'Manual')
  const [month, setMonth] = useState(restored?.month ?? today)
  const [filters, setFilters] = useState<Filters>(restored?.filters ?? noFilters)
  const [search, setSearch] = useState(restored?.search ?? '')
  const shownView = useRef({ scope, view, group, order, month, filters, search })
  shownView.current = { scope, view, group, order, month, filters, search }
  // A newer build the server serves now, and the changes sent that it hasn't answered yet, which a reload would cut off.
  const [newBuild, setNewBuild] = useState('')
  const saving = useRef(0)
  const reload = () => {
    try { sessionStorage.setItem(viewKey, JSON.stringify(shownView.current)) } catch { /* it opens on All tasks */ }
    location.reload()
  }
  const [sidebar, setSidebar] = useState(!mobileQuery.matches)
  const [editor, setEditor] = useState<Task>()
  const [projectEditor, setProjectEditor] = useState<{ project: Project; select?: (id: string) => void }>()
  const [settings, setSettings] = useState(false)
  const [notice, setNotice] = useState<{ message: string; undo?: PlanDiff }>()
  const [profileId, setProfileId] = useState(() => { try { return preview ? '' : localStorage.getItem(profileKey) ?? '' } catch { return '' } })
  const [profileEditor, setProfileEditor] = useState<Profile>()
  // Per repo, the board changes its TODO.md or PLAN.md don't show yet, from the server.
  const [repoSyncErrors, setRepoSyncErrors] = useState<string[]>([])
  useEffect(() => window.duskboard?.onRepoSyncErrors?.(setRepoSyncErrors), [])
  // Planning blocks that may be another board's. The desktop also lists them as errors, for earlier board pages.
  const [planningClaims, setPlanningClaims] = useState<PlanningClaim[]>([])
  useEffect(() => window.duskboard?.onPlanningClaims?.(setPlanningClaims), [])
  const syncErrors = repoSyncErrors.filter(error => !planningClaims.some(claim => claim.message === error))
  function claimPlanningBlock(claim: PlanningClaim) {
    window.duskboard?.claimPlanningBlock?.(claim.path, claim.file).then(message => {
      setPlanningClaims(claims => claims.filter(c => c.path !== claim.path || c.file !== claim.file))
      setNotice({ message })
    }, (error: Error) => setNotice({ message: desktopError(error) }))
  }
  const repos = useRepos(server && !preview, message => setNotice({ message }))
  // The desktop app has downloaded a new version of itself: restarting installs it, and so does quitting.
  const [update, setUpdate] = useState<{ version: string }>()
  useEffect(() => window.duskboard?.onUpdateReady?.(setUpdate), [])
  const [drift, setDrift] = useState<Record<string, number>>({})
  const profile = plan.profiles.find(f => f.id === profileId) ?? plan.profiles[0]
  const board = profileBoard(plan, profile.id)
  const project = board.projects.find(p => p.id === scope)
  const onRepos = repos.shown && scope === reposScope
  const visible = visibleTasks(board, scope, today, filters, search, order)
  const behind = [...new Set(visible.flatMap(t => t.repos))].filter(r => drift[r]).sort()
  const filtered = !!(search.trim() || filters.date || filters.project.length || filters.priority.length || filters.status.length)
  const boardTasks = filtered || scope === 'Completed' ? visible : visible.filter(t => onBoard(t, today))
  const sections = sectionsFor(boardTasks, board.projects, group).filter(section => {
    if (group === 'Project' && project) return section.key === project.id
    if (group !== 'Status') return true
    if (scope === 'Completed') return section.key === 'Done'
    if (scope !== 'All tasks' && scope !== 'Today' && !project) return section.key !== 'Done'
    return true
  })

  const clear = () => { setFilters(noFilters); setSearch('') }
  const select = (key: string) => {
    setScope(key)
    clear()
    if (mobileQuery.matches) setSidebar(false)
    const first = visibleTasks(board, key, today, noFilters, '', 'Date')[0]
    setMonth((key === 'Upcoming' || key === 'Overdue') && first ? first.date : today)
  }
  // A board from the server: its answer to a change, or a change made elsewhere. AI changes come with a message and Undo.
  const receive = ({ plan: next, version, message }: { plan: Plan; version: number; message?: string }) => {
    if (version <= shown.current) return
    const undo = message && version === shown.current + 1 ? planDiff(next, latest.current) : undefined
    shown.current = version
    latest.current = next
    setPlan(next)
    setScope(s => isPage(s) || next.projects.some(p => p.id === s) ? s : 'All tasks')
    if (message) setNotice({ message, undo })
  }
  // The server merges the change into its board. A change it refuses, or never gets, is undone here too.
  const send = (previous: Plan, next: Plan) => {
    saving.current++
    return fetch('/api/changes',
      { method: 'POST', headers: { 'content-type': 'application/json', ...workspaceHeaders(hosted) }, body: JSON.stringify(planDiff(previous, next)) })
      .then(response => [401, 402, 409].includes(response.status) ? location.reload() : response.ok ? response.json() : Promise.reject())
      .then(update => { if (update) { setStorageError(false); receive(update) } })
      .catch(() => {
        setStorageError(true)
        latest.current = applyDiff(latest.current, planDiff(next, previous))
        setPlan(latest.current)
      })
      .finally(() => saving.current--)
  }
  const commit = (next: Plan, message?: string) => {
    if (hosted?.readOnly) { setNotice({ message: 'This workspace is read-only.' }); return }
    // Leave unreadable data untouched and keep export available in restricted browsers.
    if (!preview && !initial.error) {
      if (server) void send(latest.current, next)
      else try {
        localStorage.setItem(storageKey, JSON.stringify(next))
        setStorageError(false)
      } catch { setStorageError(true) }
    }
    // Undo reverses only this change, so it keeps what others changed since.
    setNotice(message ? { message, undo: planDiff(next, latest.current) } : undefined)
    latest.current = next
    setPlan(next)
  }
  const save = (edited: Task) => {
    const current = plan.tasks.find(prev => prev.id === edited.id)
    // Only the fields changed in the editor, so a change made on another device while it was open stays.
    const fields = Object.entries(edited).filter(([key, value]) => editor?.id !== edited.id || JSON.stringify(value) !== JSON.stringify(editor[key as keyof Task]))
    const merged: Task = current ? { ...current, ...Object.fromEntries(fields) } : edited
    if (current && editor?.id === edited.id && merged.items !== current.items) {
      merged.items = mergeChecklist(editor.items, current.items, edited.items).items
    }
    // The status may come from one device and the completion date from the other: keep them in agreement.
    const t = setStatus(merged, merged.status, today)
    const tasks = current ? plan.tasks.map(prev => prev === current ? t : prev) : [t, ...plan.tasks]
    const next = { ...plan, tasks }
    const hidden = !visibleTasks(profileBoard(next, profile.id), scope, today, filters, search, order).some(task => task.id === t.id)
    commit(next, hidden ? 'Task saved outside this view' : !current ? 'Task created' :
      current.status !== t.status ? 'Moved to ' + t.status : undefined)
    setEditor(undefined)
  }
  const remove = (t: Task) => {
    commit({ ...plan, tasks: plan.tasks.filter(prev => prev.id !== t.id) }, 'Task deleted')
    setEditor(undefined)
  }
  const duplicate = (t: Task) => setEditor({ ...setStatus(t, 'To do', today), id: uid(),
    title: t.title + ' (copy)', items: t.items.map(i => ({ ...i, checked: false })) })
  const add = (key?: string, date?: string) => {
    let draft = newTask(project?.id ?? filters.project[0] ?? board.projects[0].id)
    draft.priority = filters.priority[0] ?? draft.priority
    draft.date = date ?? (scope === 'Today' || filters.date === 'Today' ? today : scope === 'Upcoming' ? offset(today, 1) : '')
    if (filters.date === 'Planned') draft.dateKind = 'Planned'
    draft = setStatus(draft, filters.status[0] ?? (scope === 'Completed' ? 'Done' : 'To do'), today)
    setEditor(key ? assignGroup(draft, group, key, today) : draft)
  }
  const editProject = (p?: Project, onNew?: (id: string) => void) =>
    setProjectEditor({ project: p ?? { id: uid(), name: '', icon: 'folder', color: 'purple', profile: profile.id }, select: onNew })
  // A project moved to another profile takes its tasks along, and leaves this board. created: a profile made in the
  // project editor, which starts with this project.
  const saveProject = (p: Project, created?: Profile) => {
    const previous = plan.projects.find(prev => prev.id === p.id)
    const profiles = created ? [...plan.profiles, created] : plan.profiles
    const edited = { ...plan, profiles, projects: previous
      ? plan.projects.map(prev => prev === previous ? { ...p, profile: previous.profile } : prev) : [...plan.projects, p] }
    const moved = !!previous && previous.profile !== p.profile
    commit(moveProject(edited, p.id, p.profile).plan,
      moved ? `Moved to ${profiles.find(f => f.id === p.profile)?.name}` : undefined)
    if (moved) {
      if (scope === p.id) select('All tasks')
      setFilters(f => ({ ...f, project: f.project.filter(k => k !== p.id) }))
    }
    if (projectEditor?.select) projectEditor.select(p.id)
    else if (!previous) select(p.id)
    setProjectEditor(undefined)
  }
  const switchProfile = (id: string) => {
    setProfileId(id)
    try { if (!preview) localStorage.setItem(profileKey, id) } catch { /* the profile just won't be remembered */ }
    select('All tasks')
  }
  // A new profile starts with an Inbox project, since every board needs one.
  const saveProfile = (f: Profile) => {
    if (plan.profiles.some(prev => prev.id === f.id)) commit({ ...plan, profiles: plan.profiles.map(prev => prev.id === f.id ? f : prev) })
    else {
      commit({ ...plan, profiles: [...plan.profiles, f], projects: [...plan.projects, inboxFor(f.id)] })
      switchProfile(f.id)
    }
    setProfileEditor(undefined)
  }
  const removeProfile = (f: Profile) => {
    const profiles = plan.profiles.filter(prev => prev.id !== f.id)
    commit({ ...plan, profiles, projects: plan.projects.filter(p => p.profile !== f.id) }, 'Profile deleted')
    switchProfile(profiles[0].id)
    setProfileEditor(undefined)
  }

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), 6000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    const update = () => setToday(dayKey())
    const resize = () => setSidebar(!mobileQuery.matches)
    const timer = setInterval(update, 30000)
    mobileQuery.addEventListener('change', resize)
    window.addEventListener('focus', update)
    return () => {
      clearInterval(timer)
      mobileQuery.removeEventListener('change', resize)
      window.removeEventListener('focus', update)
    }
  }, [])
  useEffect(() => {
    if (preview || server) return
    const sync = (e: StorageEvent) => {
      if (e.key !== storageKey || !e.newValue) return
      try {
        const next = parsePlan(e.newValue)
        if (project && !next.projects.some(p => p.id === project.id)) setScope('All tasks')
        setPlan(next)
        setEditor(undefined)
        setProjectEditor(undefined)
        setSettings(false)
        setNotice({ message: 'Board updated in another tab' })
      } catch { setStorageError(true) }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [preview, project])
  useEffect(() => {
    if (preview || !server) return
    let source: EventSource | undefined
    let retry: ReturnType<typeof setTimeout>
    // While the server restarts, the proxies answer with an error and EventSource stops for good: start it again.
    const connect = () => {
      source = new EventSource('/api/events' + (hosted ? '?workspace=' + hosted.id : ''))
      source.onmessage = e => {
        setStorageError(false)
        const update = JSON.parse(e.data)
        if (update.drift) setDrift(update.drift)
        if (update.plan) receive(update)
        // Each connection starts with the build the server has, so a window open across a deploy finds out here.
        if (update.build && build) setNewBuild(update.build === build ? '' : update.build)
      }
      source.onerror = () => {
        setStorageError(true)
        if (source?.readyState === EventSource.CLOSED) retry = setTimeout(async () => {
          const response = await fetch('/api/plan', { headers: workspaceHeaders(hosted) }).catch(() => undefined)
          if (response && [401, 409].includes(response.status)) location.reload()
          else connect()
        }, 5000)
      }
    }
    connect()
    return () => { source?.close(); clearTimeout(retry) }
  }, [])
  // After a deploy, the new page loads while nobody is looking at this window: hidden, minimized or behind another app.
  // Not while a dialog is open or a change is on its way, and only once per build, in case a proxy still serves the
  // old page. Someone using the window gets a Reload button instead.
  useEffect(() => {
    if (!newBuild || editor || projectEditor || profileEditor || settings) return
    try { if (sessionStorage.getItem(reloadedKey) === newBuild) return } catch { return }
    let timer: ReturnType<typeof setTimeout>
    const check = () => {
      clearTimeout(timer)
      if (!document.hidden && document.hasFocus()) return
      if (saving.current) { timer = setTimeout(check, 1000); return }
      try { sessionStorage.setItem(reloadedKey, newBuild) } catch { return }
      reload()
    }
    check()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('blur', check)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('blur', check)
    }
  }, [newBuild, editor, projectEditor, profileEditor, settings])
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (preview && !(e.target instanceof Element && e.target.closest('.app'))) return
      if (editor || settings || projectEditor || document.querySelector('[data-radix-popper-content-wrapper]')) return
      if (e.key === 'Escape' && mobileQuery.matches) setSidebar(false)
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '/') { e.preventDefault(); document.getElementById('search')?.focus() }
      if (e.key === 'n') { e.preventDefault(); add() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // One button beside search for a new version: restarting the desktop app installs its update and loads the new page
  // too, so a downloaded update takes the place of a new page.
  const ready = update ? {
    text: `Duskboard ${update.version} is ready to install.`, hint: 'Restart to install it now, or it installs when you quit.',
    label: 'Restart to update', icon: <Download size={16} />, act: () => { void window.duskboard?.restartToUpdate?.() },
  } : newBuild ? {
    text: 'A new version of Duskboard is ready.', hint: 'Reload to use it.',
    label: 'Reload to update', icon: <RefreshCw size={16} />, act: reload,
  } : undefined

  return <div className="app">
    {sidebar && <>
      <button className="mobile-shade" onClick={() => setSidebar(false)} aria-label="Close navigation" />
      <Sidebar plan={board} scope={scope} today={today} select={select} reposBehind={repos.shown ? repos.behind : undefined} editProject={editProject}
        profiles={plan.profiles} profile={profile} switchProfile={switchProfile} editProfile={f => setProfileEditor(f ?? { id: uid(), name: '' })}
        settings={() => setSettings(true)} toggle={() => setSidebar(false)} />
    </>}
    <div className="task-area" role={preview ? undefined : 'main'}>
      {hosted?.readOnly && <div className="warning" role="status">This workspace is read-only.
        <button onClick={() => setSettings(true)}>Workspace settings</button></div>}
      {storageError && <div className="warning" role="alert">{server ? "Can't reach the server, so changes aren't saved." : 'Browser storage unavailable. Changes may be lost on reload.'}
        <button onClick={() => exportPlan(plan)}>Export backup</button>
      </div>}
      <header className="page-head">
        <div className="title-row">
          {!sidebar && <button className="icon-btn" aria-label="Open sidebar" onClick={() => setSidebar(true)}><PanelLeft size={20} /></button>}
          {project && <ProjectIcon project={project} size={26} />}
          {preview ? <h2 className="trim preview-title">{project?.name ?? scope}</h2> : <h1 className="trim">{project?.name ?? scope}</h1>}
          {project && <button className="icon-btn" aria-label="Edit project" onClick={() => editProject(project)}><Pencil size={16} /></button>}
          <div className="end actions">
            {ready && <span className="update" role="status"><span className="sr-only">{ready.text}</span>
              <button className="update-btn" onClick={ready.act} aria-label={ready.label} title={ready.text + ' ' + ready.hint}>
                {ready.icon}<span>{ready.label}</span></button></span>}
            {onRepos ? <RepoActions repos={repos} /> : <>
              <SearchBox search={search} setSearch={setSearch} />
              <button className="btn primary new-task" disabled={hosted?.readOnly} onClick={() => add()} title="New task (N)" aria-label="New task"><Plus size={18} /><span>New task</span></button>
            </>}
          </div>
        </div>
        {!onRepos && <Toolbar view={view} changeView={setView} filters={filters} changeFilters={setFilters} projects={board.projects}
          group={group} changeGroup={setGroup} order={order} changeOrder={setOrder} projectScope={!!project} />}
        {syncErrors.length > 0 && <p className="drift" role="status" title={syncErrors.join('\n')}>
          <FolderGit2 size={15} />Planning file sync needs attention. {syncErrors[0]}</p>}
        {planningClaims.map(claim => <p className="drift" role="status" key={claim.path + claim.file} title={claim.path}>
          <FolderGit2 size={15} />{claim.file} in {claim.path.split(/[\\/]/).pop()} has tasks that aren't on this board, so it
          isn't syncing. Choosing this board takes them out of the file; they stay on their own board.
          <button className="text-btn" disabled={hosted?.readOnly} onClick={() => claimPlanningBlock(claim)}>Sync it with this board</button></p>)}
        {behind.length > 0 && <p className="drift" title={"Board changes that the planning files on your computers don't show " +
          "yet. Each computer's desktop app writes them while it runs, so a closed app or a paused sync leaves its copy behind. " +
          "A repo you don't sync counts the changes no one's sync or AI has handled.\n" + behind.map(r => `${r}: ${drift[r]}`).join('\n')}>
          <FolderGit2 size={15} />Not in your planning files yet: {behind.map(r => `${r.split('/').pop()} (${drift[r]})`).join(', ')}</p>}
      </header>
      <TaskContext.Provider value={{ projects: board.projects, tasks: plan.tasks, today, group, order, edit: setEditor,
        save, remove, duplicate, add, reorder: tasks => commit({ ...plan, tasks }, 'Task moved') }}>
        {onRepos ? <ReposPage repos={repos} tasks={plan.tasks} /> : !visible.length && (filtered || view !== 'Calendar') ?
          <div className="empty"><SearchX size={30} /><h2>{filtered ? 'No matching tasks' :
            scope === 'Upcoming' ? 'No upcoming tasks' : scope === 'Overdue' ? 'No overdue tasks' :
            scope === 'Today' ? 'No tasks scheduled for today' : 'No tasks here'}</h2>
            {filtered ? <button className="btn" onClick={clear}>Clear search and filters</button> :
              scope === 'Overdue' ? <button className="btn" onClick={() => select('All tasks')}>View all tasks</button> :
                <button className="btn" onClick={() => add()}>Add task</button>}
          </div> :
          view === 'Board' ? <Board key={scope + group} sections={sections} query={JSON.stringify([search, filters])} /> :
          view === 'List' ? <ListView key={scope + group} sections={sections} /> :
          <CalendarView key={scope} visible={visible} month={month} change={setMonth} />}
      </TaskContext.Provider>
    </div>
    {notice && <div className="toast" role="status">{notice.message}
      {notice.undo && <button onClick={() => {
        const next = applyDiff(latest.current, notice.undo!)
        if (project && !next.projects.some(p => p.id === project.id)) select('All tasks')
        commit(next)
      }}>Undo</button>}
      <button className="icon-btn" aria-label="Dismiss" onClick={() => setNotice(undefined)}><X size={16} /></button>
    </div>}
    {editor && <TaskEditor initial={editor} projects={board.projects} today={today} existing={plan.tasks.some(t => t.id === editor.id)} preview={preview}
      close={() => setEditor(undefined)} save={save} remove={() => remove(editor)} addProject={cb => editProject(undefined, cb)} />}
    {projectEditor && <ProjectEditor initial={projectEditor.project} plan={plan} close={() => setProjectEditor(undefined)}
      save={saveProject} remove={() => {
        const id = projectEditor.project.id
        if (scope === id) select('All tasks')
        setFilters(f => ({ ...f, project: f.project.filter(k => k !== id) }))
        commit({ ...plan, projects: plan.projects.filter(p => p.id !== id) }, 'Project deleted')
        setProjectEditor(undefined)
      }} />}
    {profileEditor && <ProfileEditor initial={profileEditor} plan={plan} close={() => setProfileEditor(undefined)}
      save={saveProfile} remove={() => removeProfile(profileEditor)} />}
    {settings && <Settings plan={plan} preview={preview} close={() => setSettings(false)} save={next => {
      if (next.tasks !== plan.tasks) select('All tasks')
      commit(next, next.tasks !== plan.tasks ? 'Backup imported' : 'Settings saved')
      setSettings(false)
    }} />}
  </div>
}
