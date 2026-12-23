import { useState, type ReactNode } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import * as Popover from '@radix-ui/react-popover'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Book, Box, Briefcase, CalendarClock, CalendarDays, CalendarPlus, Check, ChevronDown, ChevronLeft, ChevronRight,
  CircleCheck, CircleDashed, CirclePause, Clock3, Code2, Coffee, FileText, Flag, Folder, Gamepad2, Globe,
  Heart, House, Layers, Phone, Rocket, ShoppingBag, Wrench, X,
} from 'lucide-react'
import {
  carriedOver, localDate, monthGrid, monthName, monthStart, offset, overdue, shortDate,
  type Group, type Priority, type Project, type Status, type Task,
} from './model'
import type { RepoAction, RepoResult, RepoStatus } from './clones'

export const projectIcons = {
  box: Box, bag: ShoppingBag, game: Gamepad2, phone: Phone, clock: Clock3, wrench: Wrench,
  layers: Layers, folder: Folder, code: Code2, globe: Globe, book: Book, home: House,
  rocket: Rocket, briefcase: Briefcase, heart: Heart, coffee: Coffee,
}
export function ProjectIcon({ project, size = 16 }: { project: Project; size?: number }) {
  const Icon = projectIcons[project.icon]
  return <Icon className={project.color} size={size} strokeWidth={2} />
}
export function ProjectTag({ project }: { project: Project }) {
  return <span className={'project-tag ' + project.color}><ProjectIcon project={project} size={14} /><span>{project.name}</span></span>
}

declare global {
  // The server page also runs inside earlier desktop shells with just the original connectAI button.
  interface Window { duskboard?: { dragTask: (task: Task, project: string) => void
    onRepoSyncErrors?: (callback: (errors: string[]) => void) => () => void
    onPlanningClaims?: (callback: (claims: PlanningClaim[]) => void) => () => void
    claimPlanningBlock?: (path: string, file: string) => Promise<string>
    connectAI: (token: string) => Promise<AIConnection | undefined>
    aiStatus?: () => Promise<AssistantStatus>
    aiUpdate?: (id: AssistantId | 'other' | 'cloud' | 'background', enable: boolean, token?: string) => Promise<AssistantStatus>
    repoStatus?: () => Promise<RepoStatus>
    repoAction?: (action: RepoAction, value?: string | string[] | boolean) => Promise<RepoResult>
    onRepoStatus?: (callback: (status: RepoStatus) => void) => () => void
    onUpdateReady?: (callback: (update: { version: string }) => void) => () => void
    restartToUpdate?: () => Promise<void> } }
}
// Electron puts the name of the call before the desktop app's own message.
export const desktopError = (error: Error) => error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
// A planning block with tasks that aren't on this board. message: the same text the desktop also lists as an error.
export type PlanningClaim = { path: string; file: string; message: string }
export type AssistantId = 'codex' | 'code' | 'desktop'
export type AssistantStatus = {
  background: boolean
  apps: Record<AssistantId, 'missing' | 'available' | 'local' | 'custom' | 'invalid'>
  filter: 'local' | 'custom' | 'off' | 'invalid'
  userFilter: boolean
  tokenId?: string
  url: string
  launch: { command: string; args: string[]; env?: Record<string, string> }
}
export type AIConnection = { connected: string[]; command: string }
// What Settings says once Connect AI assistants has run.
export function aiConnected(result: AIConnection | undefined) {
  if (!result) return 'Token saved: AI assistants that run Duskboard\'s MCP server on this computer can read and change the board.'
  const { connected, command } = result
  if (!connected.length) return 'Token saved, but no Claude app was found on this computer. In your AI app, add an MCP server ' +
    'that runs ' + command
  const load = [connected.includes('Claude Code') && 'new Claude Code sessions load it',
    connected.includes('Claude Desktop') && 'restart Claude Desktop to load it'].filter(Boolean).join('; ')
  return `Connected: ${connected.join(' and ')} can read and change the board. ${load[0].toUpperCase() + load.slice(1)}.`
}
// Served by Duskboard's server, which marks the page: the board lives there, shared by every device.
export const server = !!document.querySelector('meta[name="duskboard-server"]')
// Which build of the page this is, also marked by the server. Its live updates name the build it serves now.
export const build = document.querySelector('meta[name="duskboard-build"]')?.getAttribute('content') ?? ''

// Desktop app only: drags the task out as a Markdown file into a chat, folder or email. Stopping the mouse
// and touch events keeps the board's own card dragging from starting too.
export function DragOut({ task, project }: { task: Task; project: string }) {
  const desktop = window.duskboard
  if (!desktop) return null
  return <span className="drag-out" draggable title="Drag into a chat, folder or email as a Markdown file"
    onMouseDown={e => e.stopPropagation()} onTouchStart={e => e.stopPropagation()}
    onDragStart={e => { e.preventDefault(); desktop.dragTask(task, project) }}>
    <FileText size={16} />
  </span>
}

export function StatusIcon({ status }: { status: Status }) {
  switch (status) {
    case 'To do': return <CircleDashed className="todo-icon" />
    case 'In progress': return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" className="progress-icon" aria-hidden>
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="2" />
      <path d="M12 5.5a6.5 6.5 0 0 1 0 13Z" fill="currentColor" />
    </svg>
    case 'Waiting': return <CirclePause className="waiting-icon" />
    case 'Done': return <CircleCheck className="done-icon" />
  }
}

export function PriorityLabel({ priority }: { priority: Priority }) {
  return <span className={'priority ' + priority.toLowerCase()}>
    <Flag size={14} strokeWidth={1.9} fill="currentColor" />{priority}
  </span>
}

export function GroupLabel({ group, value, projects }: { group: Group; value: string; projects: Project[] }) {
  if (group === 'Priority') return <PriorityLabel priority={value as Priority} />
  if (group === 'Project') return <ProjectTag project={projects.find(p => p.id === value)!} />
  return <><StatusIcon status={value as Status} />{value}</>
}

type ChoiceProps<T extends string> = {
  label: string
  value: T
  options: readonly T[]
  onChange: (value: T) => void
  render?: (value: T) => ReactNode
  children?: ReactNode
  className?: string
  align?: 'start' | 'end'
}
export function Choice<T extends string>({ label, value, options, onChange, render, children, className = 'field-btn', align = 'start' }: ChoiceProps<T>) {
  const item = (v: T) => render ? render(v) : v
  return <Menu.Root modal={false}>
    <Menu.Trigger asChild>
      <button type="button" className={className} aria-label={label} title={label}>
        {children ?? <>{item(value)}<ChevronDown size={14} className="end" /></>}
      </button>
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Content className="menu" sideOffset={6} align={align} collisionPadding={10}>
        <Menu.Label className="menu-label">{label}</Menu.Label>
        {options.map(option => <Menu.Item key={option} className="menu-item" onSelect={() => onChange(option)}>
          {item(option)}{value === option && <Check className="end selected" size={16} />}
        </Menu.Item>)}
      </Menu.Content>
    </Menu.Portal>
  </Menu.Root>
}

export function Modal({ title, close, children, className = '' }: {
  title: string; close: () => void; children: ReactNode; className?: string
}) {
  return <Dialog.Root open onOpenChange={open => { if (!open) close() }}>
    <Dialog.Portal>
      <Dialog.Overlay className="shade">
        <Dialog.Content className={'dialog ' + className} aria-describedby={undefined}>
          <header className="dialog-head">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close className="icon-btn" aria-label="Close"><X size={19} /></Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Overlay>
    </Dialog.Portal>
  </Dialog.Root>
}

export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export function MonthButtons({ month, change }: { month: string; change: (value: string) => void }) {
  return <>
    <button type="button" aria-label="Previous month" className="icon-btn" onClick={() => change(monthStart(month, -1))}><ChevronLeft size={17} /></button>
    <strong>{monthName(month)}</strong>
    <button type="button" aria-label="Next month" className="icon-btn" onClick={() => change(monthStart(month, 1))}><ChevronRight size={17} /></button>
  </>
}

export function DatePicker({ task, today, change, full = false }: {
  task: Task; today: string; change: (patch: Pick<Task, 'date' | 'dateKind'>) => void; full?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(task.date || today)
  const [kind, setKind] = useState(task.dateKind)
  const select = (date: string) => {
    change({ date, dateKind: date ? kind : 'Deadline' })
    setOpen(false)
  }
  const isLate = overdue(task, today)
  const carried = carriedOver(task, today)
  const { date } = task
  const label = date ? task.dateKind + ' · ' + shortDate(date, today, false) + (isLate ? ' (overdue)' : carried ? ' (carried over)' : '') : 'Set date'
  return <Popover.Root open={open} onOpenChange={next => {
    if (next) { setMonth(date || today); setKind(task.dateKind) }
    setOpen(next)
  }}>
    <Popover.Trigger asChild>
      <button type="button" title={label} aria-label={label} className={
        (full ? 'field-btn' : 'date-btn') + (!date ? ' no-date' : isLate ? ' late' : task.status !== 'Done' && date === today || carried ? ' today' : '')
      }>
        {!date ? <CalendarPlus size={15} /> : task.dateKind === 'Deadline' ? <CalendarClock size={15} /> : <CalendarDays size={15} />}
        {carried && !full ? 'Carried over' : date ? (full ? task.dateKind + ' · ' : '') + shortDate(date, today) : <span>Set date</span>}
        {full && <ChevronDown size={14} className="end" />}
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="menu date-menu" sideOffset={6} collisionPadding={8} aria-label="Task date">
        <div className="segments">
          {(['Deadline', 'Planned'] as const).map(k =>
            <button type="button" key={k} aria-pressed={kind === k} onClick={() => {
              setKind(k)
              if (date) change({ date, dateKind: k })
            }}>{k}</button>)}
        </div>
        <div className="month-bar"><MonthButtons month={month} change={setMonth} /></div>
        <div className="mini-month">
          {weekdays.map(d => <span key={d}>{d[0]}</span>)}
          {monthGrid(month).map(d =>
            <button type="button" key={d} aria-label={d} aria-pressed={date === d}
              className={(d === today ? 'current ' : '') + (d.slice(0,7) !== month.slice(0,7) ? 'outside' : '')}
              onClick={() => select(d)}>{localDate(d).getDate()}</button>)}
        </div>
        <div className="quick-date">
          <button type="button" onClick={() => select(today)}>Today</button>
          <button type="button" onClick={() => select(offset(today, 1))}>Tomorrow</button>
          {date && <button type="button" onClick={() => select('')} className="danger end">Clear</button>}
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
}
