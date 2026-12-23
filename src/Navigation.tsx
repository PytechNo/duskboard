import { useRef, useState, type ComponentType } from 'react'
import * as Popover from '@radix-ui/react-popover'
import * as Menu from '@radix-ui/react-dropdown-menu'
import {
  ArrowDownUp, CalendarDays, CalendarRange, Check, ChevronsUpDown, CircleAlert, CircleCheck, Columns3, Ellipsis, FolderGit2,
  LayoutGrid, List, ListFilter, PanelLeft, Pencil, Plus, Search, Settings, SlidersHorizontal, Sun, X,
} from 'lucide-react'
import {
  dateFilters, groups, inScope, noFilters, orders, priorities, scopes, statuses,
  type Filters, type Group, type Order, type Plan, type Profile, type Project, type Scope, type View,
} from './model'
import { reposScope } from './Repos'
import { Choice, PriorityLabel, ProjectIcon, StatusIcon } from './ui'
import { Landscape } from './Landscape'
import { Logotype } from './Logotype'

const navIcons = [LayoutGrid, Sun, CalendarRange, CircleAlert, CircleCheck]
export function Sidebar({ plan, today, scope, select, reposBehind, editProject, profiles, profile, switchProfile, editProfile, settings, toggle }: {
  plan: Plan; today: string; scope: string; select: (scope: string) => void
  reposBehind?: number // only where there is a Repos page
  editProject: (project?: Project) => void; profiles: Profile[]; profile: Profile
  switchProfile: (id: string) => void; editProfile: (profile?: Profile) => void; settings: () => void; toggle: () => void
}) {
  const initials = plan.user.trim().split(/\s+/).slice(0,2).map(name => name[0]).join('').toUpperCase()
  // Today's count is what's left to do, not what's already in its Done column.
  const count = (key: string) => plan.tasks.filter(t => inScope(t, key, today) && !(key === 'Today' && t.status === 'Done')).length
  return <aside className="sidebar">
    <div className="brand-row">
      <button className="brand" onClick={() => select('All tasks')}>
        <Logotype />
      </button>
      <button className="icon-btn end" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={toggle}><PanelLeft size={18} /></button>
    </div>
    <Menu.Root modal={false}>
      <Menu.Trigger asChild>
        <button className="profile-switch" aria-label={'Profile: ' + profile.name}>
          <span className="trim">{profile.name}</span><ChevronsUpDown size={16} className="end" />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={4} collisionPadding={8} className="menu">
          <Menu.Label className="menu-label">Profiles</Menu.Label>
          {profiles.map(f => <Menu.Item key={f.id} className="menu-item" onSelect={() => switchProfile(f.id)}>
            <span className="trim">{f.name}</span>{f.id === profile.id && <Check className="selected end" />}
          </Menu.Item>)}
          <Menu.Separator className="separator" />
          <Menu.Item className="menu-item" onSelect={() => editProfile(profile)}><Pencil />Edit profile</Menu.Item>
          <Menu.Item className="menu-item" onSelect={() => editProfile()}><Plus />New profile</Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
    <nav aria-label="Tasks and projects">
      {scopes.map((key: Scope, i) => {
        const Icon = navIcons[i]
        return <button key={key} className="nav-item" aria-current={scope === key ? 'page' : undefined} onClick={() => select(key)}>
          <Icon size={18} />{key}
          <span className={'nav-count end' + (key === 'Overdue' && count(key) ? ' late' : '')}>{count(key)}</span>
        </button>
      })}
      {reposBehind !== undefined && <button className="nav-item" aria-current={scope === reposScope ? 'page' : undefined} onClick={() => select(reposScope)}>
        <FolderGit2 size={18} />{reposScope}
        {reposBehind > 0 && <span className="nav-count end" title={`${reposBehind} behind on this computer`}>{reposBehind}</span>}
      </button>}
      <div className="projects-head">
        <h2>Projects</h2>
        <button className="icon-btn" aria-label="New project" title="New project" onClick={() => editProject()}><Plus size={17} /></button>
      </div>
      <div className="nav-projects">
      {plan.projects.map(project => <div key={project.id} className="nav-project">
        <button className="nav-item" aria-current={scope === project.id ? 'page' : undefined} onClick={() => select(project.id)}>
          <ProjectIcon project={project} size={18} /><span className="trim">{project.name}</span>
          <span className="nav-count end">{count(project.id)}</span>
        </button>
        <button className="icon-btn nav-edit" aria-label={'Edit ' + project.name} onClick={() => editProject(project)}><Ellipsis size={17} /></button>
      </div>)}
      </div>
    </nav>
    <Landscape />
    <button className="profile" aria-label="Settings" onClick={settings}>
      <span className="avatar">{initials}</span><span className="trim">{plan.user}</span><Settings size={18} className="end" />
    </button>
  </aside>
}

function FilterMenu({ filters, change, projects, projectScope }: {
  filters: Filters; change: (next: Filters) => void; projects: Project[]; projectScope: boolean
}) {
  const total = filters.project.length + filters.priority.length + filters.status.length + Number(!!filters.date)
  const [tab, setTab] = useState<keyof Filters>('priority')
  const options = {
    priority: priorities, status: statuses, project: projects.map(p => p.id), date: dateFilters,
  }
  const keys = (['priority', 'date', 'status', 'project'] as const).filter(k => !(k === 'project' && projectScope))
  const field = projectScope && tab === 'project' ? 'priority' : tab
  return <Popover.Root>
    <Popover.Trigger asChild>
      <button className={'tool' + (total ? ' active' : '')} aria-label="Filter" title="Filter">
        <ListFilter /><span>Filter</span>{!!total && <b>{total}</b>}
      </button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" className="menu filter" sideOffset={8} collisionPadding={8}>
        <div className="filter-top">Filter tasks<button className="text-btn end" onClick={() => change(noFilters)} disabled={!total}>Clear all</button></div>
        <div className="filter-content">
          <div>
            {keys.map(k => <button key={k} className="menu-item" aria-pressed={field === k} onClick={() => setTab(k)}>
              {k}{!!filters[k].length && <Check className="end selected" />}
            </button>)}
          </div>
          <div>
            {options[field].map(value => {
              const filter = filters[field]
              const checked = typeof filter === 'string' ? filter === value : (filter as string[]).includes(value)
              const project = projects.find(p => p.id === value)
              return <button key={value} className="menu-item" role="checkbox" aria-checked={checked} onClick={() => {
                const next = typeof filter === 'string' ? (checked ? '' : value) :
                  checked ? filter.filter(item => item !== value) : [...filter, value]
                change({ ...filters, [field]: next })
              }}>
                {field === 'priority' ? <PriorityLabel priority={value as typeof priorities[number]} /> :
                  field === 'project' && project ? <><ProjectIcon project={project} /><span className="trim">{project.name}</span></> :
                    <>{field === 'status' && <StatusIcon status={value as typeof statuses[number]} />}{value}</>}
                {checked && <Check className="end selected" />}
              </button>
            })}
          </div>
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
}

const views: [View, ComponentType][] = [['Board', Columns3], ['List', List], ['Calendar', CalendarDays]]
export function Toolbar({ view, changeView, filters, changeFilters, group, changeGroup, order, changeOrder, projects, projectScope }: {
  view: View; changeView: (v: View) => void; filters: Filters; changeFilters: (f: Filters) => void
  group: Group; changeGroup: (g: Group) => void; order: Order; changeOrder: (o: Order) => void
  projects: Project[]; projectScope: boolean
}) {
  return <div className="toolbar">
    <div className="tabs" role="group" aria-label="View">
      {views.map(([v, Icon]) => <button key={v} aria-pressed={v === view} onClick={() => changeView(v)}>
        <Icon />{v}
      </button>)}
    </div>
    <div className="tools">
      <FilterMenu filters={filters} change={changeFilters} projects={projects} projectScope={projectScope} />
      <Choice label="Sort by" align="end" value={order} options={orders} onChange={changeOrder} className={'tool' + (order === 'Manual' ? '' : ' active')}>
        <ArrowDownUp /><span>{order === 'Manual' ? 'Sort' : order}</span>
      </Choice>
      {view !== 'Calendar' && <>
        <div className="tool-divider" />
        <Choice label="Group by" align="end" value={group} options={groups} onChange={changeGroup}
          className={'tool group-tool' + (group === 'Status' ? '' : ' active')}>
          <SlidersHorizontal /><span>Group by</span>
        </Choice>
      </>}
    </div>
  </div>
}

export function SearchBox({ search, setSearch }: { search: string; setSearch: (q: string) => void }) {
  const [expanded, setExpanded] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  return <div className={'search' + (expanded || search ? ' expanded' : '')}>
    <button onClick={() => { setExpanded(true); input.current?.focus() }} aria-label="Search"><Search size={17} /></button>
    <input type="text" id="search" placeholder="Search tasks..." aria-label="Search tasks" value={search} ref={input}
      onChange={e => setSearch(e.target.value)} onFocus={() => setExpanded(true)} onBlur={() => setExpanded(false)}
      onKeyDown={e => { if (e.key === 'Escape') { setSearch(''); input.current?.blur() } }} />
    {search ? <button aria-label="Clear search" onClick={() => { setSearch(''); input.current?.blur() }}><X size={15} /></button> : <kbd>/</kbd>}
  </div>
}
