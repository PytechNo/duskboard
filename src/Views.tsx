import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors,
  type CollisionDetection,
} from '@dnd-kit/core'
import { CalendarCheck, Check, CheckCheck, ChevronDown, ChevronRight, Copy, Ellipsis, FolderGit2, ListChecks, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import {
  assignGroup, calendarDate, localDate, monthGrid, monthStart, moveTask, overdue, priorities, setStatus,
  shortDate, statuses, type Group, type Order, type Project, type Section, type Task,
} from './model'
import { Choice, DatePicker, DragOut, GroupLabel, Modal, MonthButtons, PriorityLabel, ProjectTag, StatusIcon, weekdays } from './ui'

export const TaskContext = createContext<{
  projects: Project[]
  tasks: Task[]
  today: string
  group: Group
  order: Order
  edit: (task: Task) => void
  save: (task: Task) => void
  remove: (task: Task) => void
  duplicate: (task: Task) => void
  add: (section?: string, date?: string) => void
  reorder: (tasks: Task[]) => void
}>(null!)

function TaskMenu({ task }: { task: Task }) {
  const { today, edit, save, remove, duplicate } = useContext(TaskContext)
  return <Menu.Root modal={false}>
    <Menu.Trigger asChild><button className="icon-btn more" aria-label={'Actions for ' + task.title}><Ellipsis size={18} /></button></Menu.Trigger>
    <Menu.Portal>
      <Menu.Content align="end" sideOffset={4} collisionPadding={8} className="menu">
        <Menu.Item className="menu-item" onSelect={() => edit(task)}><Pencil />Edit task</Menu.Item>
        <Menu.Item className="menu-item" onSelect={() => duplicate(task)}><Copy />Duplicate</Menu.Item>
        <Menu.Separator className="separator" />
        <Menu.Label className="menu-label">Move to</Menu.Label>
        {statuses.map(s => <Menu.Item key={s} className="menu-item" onSelect={() => save(setStatus(task, s, today))}>
          <StatusIcon status={s} />{s}{s === task.status && <Check className="selected end" />}
        </Menu.Item>)}
        <Menu.Separator className="separator" />
        <Menu.Item className="menu-item danger" onSelect={() => remove(task)}><Trash2 />Delete task</Menu.Item>
      </Menu.Content>
    </Menu.Portal>
  </Menu.Root>
}

export function TaskInfo({ task, list = false }: { task: Task; list?: boolean }) {
  const { projects, today, edit, save } = useContext(TaskContext)
  const project = projects.find(p => p.id === task.project)!
  const done = task.status === 'Done'
  const title = <button className="task-title" onClick={() => edit(task)}>{task.title}</button>
  const tag = <ProjectTag project={project} />
  const date = done
    ? <span className="completed-date" title={'Completed ' + task.completed}><CalendarCheck size={15} />{shortDate(task.completed, today, false)}</span>
    : <DatePicker task={task} today={today} change={patch => save({ ...task, ...patch })} />
  const priority = <Choice label="Change priority" className="priority-btn" value={task.priority} options={priorities}
    render={p => <PriorityLabel priority={p} />} onChange={p => save({ ...task, priority: p })}>
    <PriorityLabel priority={task.priority} />
  </Choice>
  // Cards show each repo's last part (duskboard for github.com/owner/duskboard); the full ids are in the tooltip.
  const repos = task.repos.length > 0 && <span className="repos" title={'Repositories: ' + task.repos.join(', ')}>
    <FolderGit2 size={15} /><span>{task.repos.map(r => r.split('/').pop()).join(', ')}</span></span>
  const steps = task.items.length > 0 && <button className="step-count" title="Edit checklist" onClick={() => edit(task)}>
    <ListChecks size={16} />{task.items.filter(i => i.checked).length}/{task.items.length}
  </button>

  if (list) return <div className={'list-row' + (done ? ' done' : '')}>
    <Choice label="Change status" className="icon-btn list-status" value={task.status} options={statuses}
      render={s => <><StatusIcon status={s} />{s}</>} onChange={s => save(setStatus(task, s, today))}>
      <StatusIcon status={task.status} />
    </Choice>
    {title}{tag}{priority}{date}<TaskMenu task={task} />
  </div>
  return <>
    <div className="card-top">{tag}<DragOut task={task} project={project.name} /><TaskMenu task={task} /></div>
    {title}
    <div className="card-meta">
      {done ? date : <>{priority}{date}</>}
      {repos}
      {steps}
      {done && <button className="reopen" onClick={() => save(setStatus(task, 'To do', today))} title="Reopen task"><RotateCcw size={14} />Reopen</button>}
    </div>
  </>
}

function Card({ task, section, after }: { task: Task; section: string; after: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id })
  const { setNodeRef: dropRef, isOver } = useDroppable({ id: 'task:' + task.id, data: { section, task: task.id } })
  const { order } = useContext(TaskContext)
  return <div ref={dropRef} className={'card-slot' + (isOver && !isDragging && order === 'Manual' ? (after ? ' insert after' : ' insert') : '')}>
    <article ref={setNodeRef} {...listeners} aria-describedby={attributes['aria-describedby']}
      className={'card' + (isDragging ? ' dragging' : '') + (task.status === 'Done' ? ' done' : '')}>
      <TaskInfo task={task} />
    </article>
  </div>
}

function Column({ section, active }: { section: Section; active?: Task }) {
  const { group, projects, add } = useContext(TaskContext)
  const from = section.tasks.findIndex(t => t === active)
  const { setNodeRef, isOver } = useDroppable({ id: 'group:' + section.key, data: { section: section.key } })
  return <section className={'column' + (isOver ? ' over' : '')} ref={setNodeRef} aria-label={section.label}>
    <div className="column-head">
      <h2><GroupLabel group={group} value={section.key} projects={projects} /></h2>
      <span className="count">{section.tasks.length}</span>
      <button className="icon-btn end" aria-label={'Add task to ' + section.label} onClick={() => add(section.key)}><Plus size={18} /></button>
    </div>
    <div className="stack">
      {section.tasks.map((task, i) => <Card key={task.id} task={task} section={section.key} after={from >= 0 && i > from} />)}
      <button className="add-here" onClick={() => add(section.key)}><Plus size={16} />Add task</button>
    </div>
  </section>
}

// A mouse drags after a few pixels, so clicks still work, and a finger after a short hold, so scrolling does.
const useDragSensors = () => useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
  useSensor(TouchSensor, { activationConstraint: { delay: 260, tolerance: 7 } }))

const collision: CollisionDetection = args => {
  const hits = pointerWithin(args)
  const card = hits.find(hit => String(hit.id).startsWith('task:'))
  return card ? [card] : hits
}

export function Board({ sections, query }: { sections: Section[]; query: string }) {
  const { group, tasks, today, reorder, order, projects } = useContext(TaskContext)
  const [active, setActive] = useState<Task>()
  const board = useRef<HTMLDivElement>(null)
  // Desktop app: a card dragged past the window's edge leaves the board and carries on as DragOut's Markdown file drag.
  useEffect(() => {
    const desktop = window.duskboard
    if (!active || !desktop) return
    const leave = (e: MouseEvent) => {
      if (e.clientX >= 0 && e.clientY >= 0 && e.clientX < innerWidth && e.clientY < innerHeight) return
      window.removeEventListener('mousemove', leave)
      // dnd-kit has no cancel call, but its sensors cancel on an Escape keydown. It reads e.code; the sidebar's handler reads e.key.
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }))
      desktop.dragTask(active, projects.find(p => p.id === active.project)!.name)
    }
    window.addEventListener('mousemove', leave)
    return () => window.removeEventListener('mousemove', leave)
  }, [active, projects])
  useLayoutEffect(() => {
    const container = board.current!
    const columns = container.querySelectorAll<HTMLElement>('.stack')
    columns.forEach(column => { column.scrollTop = 0 })
    const first = Array.from(columns).find(column => column.querySelector('.card'))
    container.scrollLeft = first ? first.offsetLeft - columns[0].offsetLeft : 0
  }, [query, order])
  const sensors = useDragSensors()
  return <DndContext sensors={sensors} collisionDetection={collision}
    onDragStart={e => setActive(tasks.find(t => t.id === e.active.id))}
    onDragCancel={() => setActive(undefined)}
    onDragEnd={({ over }) => {
      setActive(undefined)
      const target = over?.data.current
      if (!active || !target || active.id === target.task) return
      const moved = assignGroup(active, group, target.section, today)
      if (order !== 'Manual' && moved.status === active.status && moved.project === active.project && moved.priority === active.priority) return
      const section = sections.find(s => s.key === target.section)!
      const from = section.tasks.indexOf(active)
      const to = section.tasks.findIndex(t => t.id === target.task)
      const before = from >= 0 && to > from ? section.tasks[to + 1]?.id : target.task
      reorder(moveTask(tasks, moved, before))
    }}>
    <div className="board" ref={board} style={{ '--columns': Math.min(4, sections.length) } as CSSProperties}>
      {sections.map(section => <Column section={section} key={section.key} active={active} />)}
    </div>
    <DragOverlay dropAnimation={null}>
      {active && <article className="card ghost"><TaskInfo task={active} /></article>}
    </DragOverlay>
  </DndContext>
}

export function ListView({ sections }: { sections: Section[] }) {
  const { projects, group, add } = useContext(TaskContext)
  const [collapsed, setCollapsed] = useState<string[]>([])
  return <div className="list-view">
    {sections.filter(section => section.tasks.length).map(section => {
      const hidden = collapsed.includes(section.key)
      return <section key={section.key}>
        <div className="column-head">
          <button aria-expanded={!hidden} onClick={() => setCollapsed(hidden ? collapsed.filter(c => c !== section.key) : [...collapsed, section.key])}>
            {hidden ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
            <GroupLabel group={group} value={section.key} projects={projects} />
            <span className="count">{section.tasks.length}</span>
          </button>
          <button className="icon-btn end" onClick={() => add(section.key)} aria-label={'Add task to ' + section.label}><Plus size={17} /></button>
        </div>
        {!hidden && section.tasks.map(task => <TaskInfo key={task.id} task={task} list />)}
      </section>
    })}
  </div>
}

function CalendarTask({ task }: { task: Task }) {
  const { projects, edit, today } = useContext(TaskContext)
  const project = projects.find(p => p.id === task.project)!
  const done = task.status === 'Done'
  return <button className={'cal-task ' + project.color + (done ? ' done' : '')}
    title={[task.title, project.name, task.priority, done ? task.status : task.date ? task.dateKind : 'No date'].join(' · ')}
    onClick={() => edit(task)}>
    {done ? <CheckCheck size={14} /> : overdue(task, today) && <span className="late">!</span>}
    <span>{task.title}</span>
  </button>
}

// A calendar task that drags onto another day. Done tasks stay put: they may show on the day they were completed.
function CalendarDrag({ task }: { task: Task }) {
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, disabled: task.status === 'Done' })
  return <div ref={setNodeRef} {...listeners} className={'cal-drag' + (isDragging ? ' dragging' : '')}><CalendarTask task={task} /></div>
}

function Day({ date, outside, children }: { date: string; outside: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: date })
  return <div ref={setNodeRef} className={'day' + (outside ? ' outside' : '') + (isOver ? ' over' : '')}>{children}</div>
}

export function CalendarView({ visible, month, change }: { visible: Task[]; month: string; change: (m: string) => void }) {
  const { today, tasks, add, projects, reorder } = useContext(TaskContext)
  const [dragging, setDragging] = useState('')
  const active = tasks.find(t => t.id === dragging)
  const sensors = useDragSensors()
  const unscheduled = visible.filter(t => !calendarDate(t))
  const [expanded, setExpanded] = useState(false)
  const [selected, setSelected] = useState(month)
  const [showDay, setShowDay] = useState('')
  const agendaDay = monthStart(selected) === monthStart(month) ? selected : month
  const tasksFor = (date: string) => visible.filter(t => calendarDate(t) === date)
  const agenda = (date: string) => <div className="agenda">
    <div className="agenda-head">
      <h2>{localDate(date).toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' })}</h2>
      <button className="text-btn" aria-label={'Add task on ' + date} onClick={() => { setShowDay(''); add(undefined, date) }}>
        <Plus size={16} />Add task
      </button>
    </div>
    {tasksFor(date).map(t => <CalendarTask key={t.id} task={t} />)}
    {!tasksFor(date).length && <p>No tasks scheduled</p>}
  </div>
  return <DndContext sensors={sensors} collisionDetection={pointerWithin}
    onDragStart={e => setDragging(String(e.active.id))}
    onDragCancel={() => setDragging('')}
    onDragEnd={({ over }) => {
      setDragging('')
      if (!active || !over || active.date === over.id) return
      reorder(tasks.map(t => t === active ? { ...t, date: String(over.id) } : t))
    }}>
    <div className="calendar-scroll">
      <div className="calendar-top">
        <div className="month-bar"><MonthButtons month={month} change={change} /></div>
        <button className="btn" onClick={() => { setSelected(today); change(today) }}>Today</button>
      </div>
      <div className="calendar-wrap">
        <div className="calendar">
          {weekdays.map(day => <div className="weekday" key={day}>{day}</div>)}
          {monthGrid(month).map(date => {
            const appointments = tasksFor(date)
            return <Day key={date} date={date} outside={monthStart(date) !== monthStart(month)}>
              <button className={'day-number' + (date === today ? ' current' : '')} onClick={() => add(undefined, date)} aria-label={'Add task on ' + date}>
                <span>{localDate(date).getDate()}</span><Plus size={15} />
              </button>
              {appointments.slice(0, 3).map(t => <CalendarDrag key={t.id} task={t} />)}
              {appointments.length > 3 && <button className="more-tasks" onClick={() => setShowDay(date)}>+{appointments.length - 3} more</button>}
              <button className={'mobile-day' + (date === today ? ' current' : '')} aria-label={'Show ' + date}
                aria-pressed={agendaDay === date} onClick={() => { setSelected(date); change(date) }}>
                {localDate(date).getDate()}
                <span>{appointments.slice(0, 3).map(t => <i key={t.id} className={projects.find(p => p.id === t.project)!.color} />)}</span>
              </button>
            </Day>
          })}
        </div>
      </div>
      <div className="mobile-agenda">{agenda(agendaDay)}</div>
      {showDay && <Modal title="Scheduled tasks" close={() => setShowDay('')} className="small-dialog">
        <div className="dialog-body">{agenda(showDay)}</div>
      </Modal>}
      {!!unscheduled.length && <>
        <button className="unscheduled" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}No date ({unscheduled.length})
        </button>
        {expanded && <div className="cal-unscheduled">{unscheduled.map(t => <CalendarDrag key={t.id} task={t} />)}</div>}
      </>}
    </div>
    <DragOverlay dropAnimation={null}>{active && <div className="cal-ghost"><CalendarTask task={active} /></div>}</DragOverlay>
  </DndContext>
}
