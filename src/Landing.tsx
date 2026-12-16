import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronDown, Columns3, Flag, Layers, ListFilter, Menu, Minus,
  MousePointer2, Play, Plus, RotateCcw, X,
} from 'lucide-react'
import { Workspace } from './Workspace'
import { Logotype } from './Logotype'
import { samplePlan } from './sample'
import { Panorama } from './Panorama'
import './landing.css'

const links = [['Live demo', '#demo'], ['Features', '#features'], ['FAQ', '#faq']]
function Header() {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLButtonElement>(null)
  return <header className="site-header" onKeyDown={event => {
    if (event.key === 'Escape' && open) { setOpen(false); menu.current?.focus() }
  }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <a href="#top" className="site-brand" aria-label="Duskboard home" onClick={() => setOpen(false)}><Logotype /></a>
    <button ref={menu} className="menu-toggle" type="button" aria-label="Navigation" aria-controls="site-links"
      aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}</button>
    <nav id="site-links" className={open ? 'expanded' : ''} aria-label="Page sections">
      {links.map(([text, href]) => <a key={href} href={href} onClick={() => setOpen(false)}>{text}</a>)}
    </nav>
    <a className="open-app" href="#app">Open app <ArrowUpRight size={17} /></a>
  </header>
}

function GetStarted() {
  return <a className="start-button" href="#app">Get started free <ArrowRight size={19} /></a>
}

function Demo() {
  const [plan, setPlan] = useState(samplePlan)
  const [revision, setRevision] = useState(0)
  return <section className="demo" id="demo" aria-label="Interactive demo" aria-describedby="sample-note">
    <div className="live-board">
      <Workspace key={revision} startingPlan={plan} preview />
    </div>
    <div className="demo-caption">
      <span id="sample-note"><MousePointer2 size={16} />Interactive demo<span className="demo-note">Changes here are temporary</span></span>
      <button onClick={() => { setPlan(samplePlan()); setRevision(n => n + 1) }}><RotateCcw size={15} />Reset demo</button>
    </div>
  </section>
}

const features = [
  { icon: Layers, label: 'Bring projects together', text: 'See every task on one board. Drag a card to update its status, or group tasks by project to see where things stand.' },
  { icon: ListFilter, label: 'Decide what comes first', text: 'Sort by urgency or filter down to today’s work. Each task keeps its project label, so you know where it belongs.' },
  { icon: CalendarDays, label: 'Plan around deadlines', text: 'Give a task a day to work on it or a firm deadline. Only missed deadlines show up in Overdue.' },
]

function FeatureDrawing({ index }: { index: number }) {
  return <div className={'feature-drawing sketch-' + index} aria-hidden="true">
    <div className="paper-grain" />
    {index === 0 ? <div className="mini-board">
      <div><b><Columns3 size={16} />In progress</b><span className="drop-target" /></div>
      <div><b><Check size={17} />Done</b><span className="drop-target" /></div>
      <div className="moving-card">
        <span><Layers size={15} />Studio</span>Review design brief
        <MousePointer2 size={32} fill="#29243d" color="white" />
      </div>
    </div> : index === 1 ? <div className="mini-list">
      {['Send launch email', 'Review design brief', 'Fix checkout flow'].map((title, i) =>
        <div key={title}><Flag size={17} fill="currentColor" /><strong>{title}</strong>{['Medium', 'High', 'Urgent'][i]}</div>)}
    </div> : <div className="mini-week">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((name,i) => <div key={name}>{name}<b>{12 + i}</b></div>)}
      <span>Draft launch email</span><span><Flag size={14} fill="currentColor" />Send email</span>
    </div>}
  </div>
}

function Features() {
  const [current, setCurrent] = useState(0)
  const [expanded, setExpanded] = useState(true)
  return <section className="feature-section" id="features">
    <div className="feature-copy">
      <h2 className="section-title">From to do to done.</h2>
      {features.map(({ icon: Icon, label, text }, i) => <div key={label} className="feature-item">
        <button onClick={() => { setExpanded(i !== current || !expanded); setCurrent(i) }}
          aria-expanded={expanded && current === i} aria-controls={'detail-' + i}>
          <Icon size={20} />{label}{expanded && i === current ? <Minus size={18} /> : <Plus size={18} />}
        </button>
        <p id={'detail-' + i} hidden={!expanded || current !== i}>{text}</p>
      </div>)}
    </div>
    <FeatureDrawing key={current} index={current} />
  </section>
}

const questions = [
  ['Is Duskboard free?', 'Yes. Open the app and start planning without an account or a credit card.'],
  ['Where are my tasks saved?', 'Your tasks stay in this browser on this device. Export a JSON backup from Settings before clearing browser data or switching devices. Changes to the live demo are temporary.'],
  ['Can I use it on my phone?', 'Yes. Swipe between columns on the board or use the list and calendar. To move your work between devices, export a backup and import it on the other device. There’s no automatic sync.'],
  ['Can I plan more than one project?', 'Yes. Add projects from the sidebar, each with its own name, color, and icon. Select a project to focus on it or choose All tasks to see everything together.'],
]

function Questions() {
  return <section id="faq" className="questions">
    <h2 className="section-title">Frequently asked questions</h2>
    <div>{questions.map(([title, text]) => <details key={title}>
      <summary>{title}<ChevronDown size={20} /></summary>
      <p>{text}</p>
    </details>)}</div>
  </section>
}

export function Landing() {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        entry.target.classList.add('in-view')
        observer.unobserve(entry.target)
      }
    }, { threshold: .1 })
    root.current?.querySelectorAll('.feature-section, .questions, .closing').forEach(section => observer.observe(section))
    return () => observer.disconnect()
  }, [])

  return <div className="landing" id="top" ref={root}>
    <main>
      <div className="intro">
        <Panorama />
        <Header />
        <div className="pitch">
          <h1>All your projects.<br />One clear view.</h1>
          <p>Duskboard brings tasks, priorities, and deadlines together in one simple workspace.</p>
          <div className="pitch-actions">
            <GetStarted />
            <a href="#demo" className="try-button"><Play size={16} fill="currentColor" />Try live demo</a>
          </div>
        </div>
      </div>
      <Demo />
      <Features />
      <Questions />
      <div className="closing">
        <Panorama evening />
        <h2 className="section-title">What’s on your board?</h2>
        <GetStarted />
      </div>
    </main>
    <footer className="site-footer">
      <a href="#top" className="site-brand" aria-label="Back to top"><Logotype /></a>
      <nav aria-label="Footer">{links.map(([text, href]) => <a key={href} href={href}>{text}</a>)}</nav>
      <a href="#app">Open app <ArrowUpRight size={16} /></a>
    </footer>
  </div>
}
