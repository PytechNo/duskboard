import { useContext, useEffect, useRef, useState } from 'react'
import { HostedContext, WorkspaceSettings, workspaceHeaders } from './Hosted'
import { Assistants } from './Assistants'
import { Check, Download, LogOut, Plus, Trash2, Upload, X } from 'lucide-react'
import { Choice, DatePicker, DragOut, GroupLabel, Modal, PriorityLabel, projectIcons, server, StatusIcon } from './ui'
import { colors, dayKey, icons, parsePlan, priorities, setStatus, statuses, uid, validRepo, type Plan, type Profile, type Project, type Task } from './model'

export function TaskEditor({ initial, projects, today, existing, close, save, remove, addProject, preview }: {
  initial: Task; projects: Project[]; today: string; existing: boolean
  preview: boolean
  close: () => void; save: (t: Task) => void; remove: () => void
  addProject: (select: (id: string) => void) => void
}) {
  const [task, setTask] = useState(initial)
  const [step, setStep] = useState('')
  const [repos, setRepos] = useState(initial.repos.join(', '))
  const [discard, setDiscard] = useState(false)
  const patch = (changes: Partial<Task>) => setTask(t => ({ ...t, ...changes }))
  const changeStep = (index: number, props: Partial<Task['items'][number]>) =>
    patch({ items: task.items.map((item, i) => i === index ? { ...item, ...props } : item) })
  const withStep = () => step.trim() ? [...task.items, { text: step.trim(), checked: false }] : task.items
  const addStep = () => { patch({ items: withStep() }); setStep('') }
  const requestClose = () => {
    if (step.trim() || repos !== initial.repos.join(', ') || JSON.stringify(initial) !== JSON.stringify(task)) setDiscard(true)
    else close()
  }

  return <Modal title={existing ? 'Edit task' : 'New task'} close={requestClose} className="task-dialog">
    <form onSubmit={event => {
      event.preventDefault()
      if (!task.title.trim()) return
      save({ ...task, title: task.title.trim(), notes: task.notes.trim(),
        items: withStep().map(i => ({ ...i, text: i.text.trim() })).filter(i => i.text),
        repos: [...new Set(repos.split(',').map(r => r.trim()).filter(Boolean))] })
    }}>
      <div className="dialog-body">
        {preview && <p className="demo-warning">Live demo. Task changes last until you leave this page.</p>}
        <textarea autoFocus className="title-input" rows={1} aria-label="Task name" placeholder="What needs to be done?" required
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }}
          value={task.title} onChange={e => patch({ title: e.target.value })} />
        <div className="fields">
          <div className="field">
            <div className="field-label">Project <button className="text-btn" type="button" onClick={() => addProject(id => patch({ project: id }))}><Plus size={14} /> New</button></div>
            <Choice label="Project" options={projects.map(p => p.id)} value={task.project}
              render={key => <GroupLabel group="Project" value={key} projects={projects} />}
              onChange={project => patch({ project })} />
          </div>
          <div className="field"><div className="field-label">Status</div>
            <Choice label="Status" options={statuses} value={task.status} render={s => <><StatusIcon status={s} />{s}</>}
              onChange={s => setTask(setStatus(task, s, today))} />
          </div>
          <div className="field"><div className="field-label">Priority</div>
            <Choice label="Priority" options={priorities} value={task.priority} render={p => <PriorityLabel priority={p} />}
              onChange={priority => patch({ priority })} />
          </div>
          <div className="field"><div className="field-label">Date</div>
            <DatePicker task={task} today={today} full change={patch} />
          </div>
        </div>
        <label className="field"><span className="field-label">Notes</span>
          <textarea placeholder="Add details or a reference…" rows={3} value={task.notes} onChange={e => patch({ notes: e.target.value })} />
        </label>
        <label className="field"><span className="field-label">Repos</span>
          <input placeholder="Repository ids, e.g. github.com/you/app" value={repos} onChange={e => {
            setRepos(e.target.value)
            e.target.setCustomValidity(e.target.value.split(',').map(r => r.trim()).filter(Boolean).every(validRepo)
              ? '' : 'Use ids such as github.com/you/app, separated by commas, without colons or backslashes.')
          }} />
        </label>
        <div>
          <div className="field-label">Checklist
            {!!task.items.length && <span>{task.items.filter(i => i.checked).length}/{task.items.length}</span>}
          </div>
          {task.items.map((item, i) => <div className="step" key={i}>
            <input type="checkbox" aria-label={item.text || 'Step ' + (i + 1)} checked={item.checked} onChange={() => changeStep(i, { checked: !item.checked })} />
            <textarea rows={1} aria-label={'Step ' + (i + 1)} value={item.text} onChange={e => changeStep(i, { text: e.target.value })} />
            <button type="button" className="icon-btn" aria-label="Remove step" onClick={() => patch({ items: task.items.filter((_, j) => j !== i) })}><X size={15} /></button>
          </div>)}
          <div className="step add-step">
            <Plus size={17} /><input placeholder="Add a step" value={step} onChange={e => setStep(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addStep() } }} />
            {step.trim() && <button type="button" className="text-btn" onClick={addStep}>Add</button>}
          </div>
        </div>
      </div>
      <footer className="dialog-actions">
        {existing && <button type="button" className="icon-btn danger" onClick={remove} aria-label="Delete task" title="Delete task"><Trash2 size={17} /></button>}
        {existing && <DragOut task={task} project={projects.find(p => p.id === task.project)?.name ?? ''} />}
        <button type="button" className="btn end" onClick={requestClose}>Cancel</button>
        <button className="btn primary" disabled={!task.title.trim()}>{existing ? 'Save changes' : 'Create task'}</button>
      </footer>
    </form>
    {discard && <Modal title="Discard changes?" close={() => setDiscard(false)} className="small-dialog">
      <footer className="dialog-actions">
        <button className="btn end" onClick={() => setDiscard(false)}>Keep editing</button>
        <button className="btn destructive" onClick={close}>Discard</button>
      </footer>
    </Modal>}
  </Modal>
}

// created: a profile made from this editor, saved with the project as its first project.
export function ProjectEditor({ initial, plan, close, save, remove }: {
  initial: Project; plan: Plan; close: () => void; save: (p: Project, created?: Profile) => void; remove: () => void
}) {
  const [project, setProject] = useState(initial)
  const [created, setCreated] = useState<Profile>()
  const [newProfile, setNewProfile] = useState<Profile>()
  const existing = plan.projects.some(p => p.id === initial.id)
  const profiles = created ? [...plan.profiles, created] : plan.profiles
  const from = plan.profiles.find(f => f.id === initial.profile)
  const to = profiles.find(f => f.id === project.profile)
  const moving = project.profile !== initial.profile
  // Every profile needs a project: one this project leaves empty gets an Inbox, as a new profile starts with.
  const leavesEmpty = moving && !plan.projects.some(p => p.id !== initial.id && p.profile === initial.profile)
  const canRemove = plan.projects.filter(p => p.profile === initial.profile).length > 1 && plan.tasks.every(t => t.project !== initial.id)
  const duplicate = plan.projects.some(p => p.id !== project.id && p.profile === project.profile &&
    p.name.toLowerCase() === project.name.trim().toLowerCase())
  return <Modal title={existing ? 'Edit project' : 'New project'} close={close} className="small-dialog">
    <form onSubmit={e => {
      e.preventDefault()
      if (project.name.trim() && !duplicate) save({ ...project, name: project.name.trim() }, created?.id === project.profile ? created : undefined)
    }}>
      <div className="dialog-body">
        <label className="field">Project name
          <input autoFocus value={project.name} required placeholder="Project name" maxLength={50} onChange={e => setProject({ ...project, name: e.target.value })} />
        </label>
        {duplicate && <div className="danger">{moving ? `${to?.name} already has a project named “${project.name.trim()}”. Rename this one to move it there.`
          : 'This project name is already in use.'}</div>}
        {existing && <div className="field">
          <div className="field-label">Profile
            <button className="text-btn" type="button" aria-label="New profile" onClick={() => setNewProfile({ id: uid(), name: '' })}><Plus size={14} /> New</button>
          </div>
          <Choice label="Profile" options={profiles.map(f => f.id)} value={project.profile}
            render={id => <span className="trim">{profiles.find(f => f.id === id)?.name}</span>}
            onChange={profile => setProject({ ...project, profile })} />
          {moving && <p>Its tasks move with it to {to?.name}.{leavesEmpty && ` ${from?.name} keeps an empty Inbox project, since every profile needs one.`}</p>}
        </div>}
        <div className="field">Color
          <div className="swatches">
            {colors.map(color => <button type="button" key={color} aria-label={color} aria-pressed={color === project.color}
              className={color} onClick={() => setProject({ ...project, color })}>{color === project.color && <Check size={16} />}</button>)}
          </div>
        </div>
        <div className="field">Icon
          <div className={'icon-grid ' + project.color}>
            {icons.map(icon => {
              const Icon = projectIcons[icon]
              return <button type="button" key={icon} aria-label={icon} aria-pressed={icon === project.icon}
                onClick={() => setProject({ ...project, icon })}><Icon size={19} /></button>
            })}
          </div>
        </div>
      </div>
      <footer className="dialog-actions">
        {existing && <span title={canRemove ? 'Delete project' : 'Keep at least one project in each profile. Move or remove this project’s tasks first.'}>
          <button type="button" className="icon-btn danger" disabled={!canRemove} onClick={remove} aria-label="Delete project"><Trash2 size={17} /></button>
        </span>}
        <button type="button" className="btn end" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!project.name.trim() || duplicate}>{existing ? 'Save changes' : 'Create project'}</button>
      </footer>
    </form>
    {newProfile && <ProfileEditor initial={newProfile} plan={{ ...plan, profiles }} first={project.name.trim() || initial.name}
      close={() => setNewProfile(undefined)} remove={() => undefined} save={f => {
        setCreated(f)
        setProject(p => ({ ...p, profile: f.id }))
        setNewProfile(undefined)
      }} />}
  </Modal>
}

// first: the project a profile made from the project editor starts with, in place of an Inbox.
export function ProfileEditor({ initial, plan, close, save, remove, first }: {
  initial: Profile; plan: Plan; close: () => void; save: (p: Profile) => void; remove: () => void; first?: string
}) {
  const [name, setName] = useState(initial.name)
  const existing = plan.profiles.some(f => f.id === initial.id)
  const projects = plan.projects.filter(p => p.profile === initial.id).map(p => p.id)
  const canRemove = plan.profiles.length > 1 && plan.tasks.every(t => !projects.includes(t.project))
  const duplicate = plan.profiles.some(f => f.id !== initial.id && f.name.toLowerCase() === name.trim().toLowerCase())
  return <Modal title={existing ? 'Edit profile' : 'New profile'} close={close} className="small-dialog">
    <form onSubmit={e => {
      e.preventDefault()
      if (name.trim() && !duplicate) save({ ...initial, name: name.trim() })
    }}>
      <div className="dialog-body">
        <label className="field">Profile name
          <input autoFocus value={name} required placeholder="Work, Personal…" maxLength={40} onChange={e => setName(e.target.value)} />
        </label>
        {duplicate && <div className="danger">This profile name is already in use.</div>}
        {!existing && <p>Each profile is a separate board with its own projects. {first
          ? `It starts with ${first}, once you save the project.` : 'It starts with an Inbox project.'}</p>}
      </div>
      <footer className="dialog-actions">
        {existing && <span title={canRemove ? 'Delete profile' : 'Keep at least one profile. Move or remove this profile’s tasks first.'}>
          <button type="button" className="icon-btn danger" disabled={!canRemove} onClick={remove} aria-label="Delete profile"><Trash2 size={17} /></button>
        </span>}
        <button type="button" className="btn end" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!name.trim() || duplicate}>{existing ? 'Save changes' : 'Create profile'}</button>
      </footer>
    </form>
  </Modal>
}

export function exportPlan(plan: Plan) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'duskboard-' + dayKey() + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}

type PlanningMode = 'local' | 'tracked'

// Where repos keep this board's tasks, for everyone on the board. Changing it moves nothing: a block already in a repo's
// TODO.md or PLAN.md keeps syncing.
function PlanningFiles() {
  const hosted = useContext(HostedContext)
  const [mode, setMode] = useState<PlanningMode>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    fetch('/api/planning-files', { headers: workspaceHeaders(hosted) }).then(r => r.ok ? r.json() : undefined)
      .then(value => value && setMode(value.planningFiles), () => undefined)
  }, [hosted])
  if (!mode) return null
  const team = hosted?.plan === 'team'
  const locked = hosted?.readOnly || (team && !hosted.owner)
  async function choose(next: PlanningMode) {
    setBusy(true)
    setError('')
    try {
      const r = await fetch('/api/planning-files', { method: 'POST', headers: { 'content-type': 'application/json',
        ...workspaceHeaders(hosted) }, body: JSON.stringify({ planningFiles: next }) })
      if (!r.ok) throw new Error((await r.json().catch(() => undefined))?.error ?? "Couldn't change it. Try again.")
      setMode(next)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="field">
    Repo planning files
    <select className="field-btn" aria-label="Repo planning files" value={mode} disabled={busy || locked}
      onChange={e => choose(e.target.value as PlanningMode)}>
      <option value="local">On each computer, ignored by Git</option>
      <option value="tracked">In the repo's TODO.md</option>
    </select>
    <p>{mode === 'local'
      ? "The desktop app keeps each repo's tasks in .duskboard/TODO.md in your own clone. Git ignores it, so syncing never changes what you commit or pull."
      : "The desktop app keeps each repo's tasks in a block in its TODO.md or PLAN.md, committed with the repo. Your AI assistants add the block."}
      {' '}A block already in a TODO.md or PLAN.md keeps syncing either way.{team && !hosted.owner && " Only the team's owner can change this."}</p>
    {error && <div className="danger" role="alert">{error}</div>}
  </div>
}

export function Settings({ plan, close, save, preview }: { plan: Plan; close: () => void; save: (p: Plan) => void; preview: boolean }) {
  const hosted = useContext(HostedContext)
  const [user, setUser] = useState(plan.user)
  const [backup, setBackup] = useState<Plan>()
  const [error, setError] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  return <Modal title="Settings" close={close} className="small-dialog">
    <form onSubmit={e => { e.preventDefault(); if (user.trim()) save({ ...plan, user: user.trim() }) }}>
      <div className="dialog-body">
        <WorkspaceSettings />
        <label className="field">Display name
          <input required maxLength={60} value={user} onChange={e => setUser(e.target.value)} />
        </label>
        <div className="field">
          Board data
          <p>{preview ? 'Changes in the demo are temporary. Use Open app to create a saved board.' :
            server ? 'Every change is saved on the server right away, and shows on your other devices.' :
            'Changes are saved in this browser on this device. Export a backup before clearing browser data or moving to another device.'}</p>
          <div className="row">
            <button type="button" className="btn" onClick={() => exportPlan(plan)}><Download size={16} />Export backup</button>
            <button type="button" className="btn" disabled={hosted?.readOnly} onClick={() => file.current?.click()}><Upload size={16} />Import</button>
            {server && <button type="button" className="btn" onClick={() => fetch('/api/logout',
              { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).finally(() => location.reload())}>
              <LogOut size={16} />Sign out</button>}
          </div>
          <input type="file" hidden ref={file} accept=".json,application/json" onChange={async e => {
            const data = e.target.files?.[0]
            if (!data) return
            e.target.value = ''
            setError(false)
            try { setBackup(parsePlan(await data.text())) } catch { setError(true) }
          }} />
          {error && <div className="danger" role="alert">Choose a valid Duskboard or Workplan JSON backup.</div>}
        </div>
        {server && <PlanningFiles />}
        {server && <Assistants />}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="btn end" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!user.trim()}>Save changes</button>
      </footer>
    </form>
    {backup && <Modal title="Replace this board?" close={() => setBackup(undefined)} className="small-dialog">
      <div className="dialog-body"><p>The backup contains {backup.projects.length} projects and {backup.tasks.length} tasks. Importing will replace the current board.</p></div>
      <footer className="dialog-actions">
        <button className="btn end" onClick={() => setBackup(undefined)}>Cancel</button>
        <button className="btn primary" onClick={() => save(backup)}>Import backup</button>
      </footer>
    </Modal>}
  </Modal>
}
