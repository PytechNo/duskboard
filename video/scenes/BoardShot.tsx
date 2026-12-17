import type { CSSProperties, ReactNode } from 'react'
import { Board, CalendarView, ListView, TaskContext, TaskInfo } from '../../src/Views'
import { Sidebar, Toolbar } from '../../src/Navigation'
import { Logotype } from '../../src/Logotype'
import { noFilters, sectionsFor, type Plan, type Status, type View } from '../../src/model'
import { storyPlan, today, type Step } from '../plan'
import { glide, progress, Pulse } from './Motion'

const noop = () => {}
export function Tasks({ plan, children }: { plan: Plan; children: ReactNode }) {
  return <TaskContext.Provider value={{ projects: plan.projects, tasks: plan.tasks, today, group: 'Status', order: 'Manual',
    edit: noop, save: noop, add: noop, remove: noop, duplicate: noop, reorder: noop }}>{children}</TaskContext.Provider>
}

export function Tabs({ plan, view = 'Board' }: { plan: Plan; view?: View }) {
  return <Toolbar view={view} changeView={noop} filters={noFilters} changeFilters={noop} group="Status" changeGroup={noop}
    order="Manual" changeOrder={noop} projects={plan.projects} projectScope={false} />
}

export function CardCopy({ plan, id, style }: { plan: Plan; id: string; style: CSSProperties }) {
  return <article className="card flying" style={style}><TaskInfo task={plan.tasks.find(t => t.id === id)!} /></article>
}

export function Columns({ plan, columns, limit }: { plan: Plan; columns: Status[]; limit?: number }) {
  const sections = sectionsFor(plan.tasks, plan.projects, 'Status')
  return <Board query="" sections={columns.map(status => {
    const section = sections.find(s => s.key === status)!
    return { ...section, tasks: section.tasks.slice(0, limit) }
  })} />
}

// Move the overlay between the two first slots. The 12px gap is shared with .board in video.css.
export function BoardShot({ frame, land, tick = Infinity }: { frame: number; land: number; tick?: number }) {
  const step: Step = frame >= tick ? 'images' : frame >= land ? 'done' : frame >= land - 30 ? 'patched' : 'open'
  const plan = storyPlan(step)
  const t = progress(frame, land - 18, 18, glide)
  const lift = Math.sin(t * Math.PI)
  const flying = t > 0 && t < 1
  const style = { '--lift': t, '--shift': t * 158 + 'px' } as CSSProperties
  return <div className={'board-shot window' + (flying ? ' moving' : '')} style={style}>
    <div className="shot-header"><div className="wordmark"><Logotype /></div><Tabs plan={plan} /></div>
    <div className="lanes">
      <Tasks plan={plan} key={step}>
        <Columns plan={plan} columns={['In progress', 'Waiting', 'Done']} limit={3} />
        {flying && <CardCopy plan={plan} id="fix" style={{ left: 'calc((100% + 12px) * ' + (2 * t / 3) + ')',
          transform: 'translateY(' + (-46 * lift) + 'px) scale(' + (1 + .045 * lift) + ') rotate(' + (-2 * lift) + 'deg)' }} />}
      </Tasks>
      <div className="target right"><Pulse frame={frame - land} /></div>
      <div className="target"><Pulse frame={frame - tick} /></div>
    </div>
  </div>
}

export function Views({ view }: { view: View }) {
  const plan = storyPlan('tour')
  const sections = sectionsFor(plan.tasks, plan.projects, 'Status')
  return <div className="views window">
    <Sidebar plan={plan} scope="All tasks" today={today} profiles={plan.profiles} profile={plan.profiles[0]}
      select={noop} editProject={noop} switchProfile={noop} editProfile={noop} settings={noop} toggle={noop} />
    <div className="task-area">
      <Tabs plan={plan} view={view} />
      <Tasks plan={plan}>
        {view === 'Board' ? <Board sections={sections} query="" /> : view === 'List' ? <ListView sections={sections} /> :
          <CalendarView visible={plan.tasks} month={today} change={noop} />}
      </Tasks>
    </div>
  </div>
}
