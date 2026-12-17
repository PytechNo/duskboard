import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight, ArrowUpRight, Bot, Check, ChevronDown, Columns3, FileText, Layers, Menu, Minus, MousePointer2, Play, Plus,
  RotateCcw, Smartphone, X,
} from 'lucide-react'
import { Workspace } from './Workspace'
import { Logotype } from './Logotype'
import { samplePlan } from './sample'
import { Panorama } from './Panorama'
import './landing.css'

// The hosted board, on its own subdomain (PLAN.md step 4). #signup opens its sign-up form.
const board = 'https://board.duskboard.app'
const trial = board + '/#signup'
const repo = 'https://github.com/PytechNo/duskboard'

const links = [['Demo', '#demo'], ['How it works', '#how'], ['Pricing', '#pricing'], ['FAQ', '#faq']]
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
    <a className="open-app" href={board}>Sign in <ArrowUpRight size={17} /></a>
  </header>
}

function GetStarted() {
  return <a className="start-button" href={trial}>Start free trial <ArrowRight size={19} /></a>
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
  { icon: FileText, label: 'Plans stay in your repos', text: 'Add two marker lines to a repo’s TODO.md or PLAN.md. Duskboard keeps the tasks between them in step with the board, both ways: tick a box in the file and the board follows.' },
  { icon: Bot, label: 'Your AI assistants use it too', text: 'Claude Code, Codex, Claude Desktop and other MCP clients list, create and update tasks. Claude on your phone connects by signing in to your board.' },
  { icon: Smartphone, label: 'Live on every device', text: 'A change on one computer or phone shows up on every open board within a second, as a board, a list or a calendar.' },
]

function FeatureDrawing({ index }: { index: number }) {
  return <div className={'feature-drawing sketch-' + index} aria-hidden="true">
    <div className="paper-grain" />
    {index === 0 ? <div className="mini-sync">
      <div className="md-file">
        <b><FileText size={14} />TODO.md</b>
        <span>## Fix checkout flow</span>
        <span>- [x] Reproduce on Safari</span>
        <span>- [<i>x</i>] Patch the payment form</span>
      </div>
      <div className="synced-card">
        <span className="tag"><Layers size={14} />Shop</span>Fix checkout flow
        <span className="count"><span>1/2</span><span>2/2</span></span>
      </div>
    </div> : index === 1 ? <div className="mini-agent">
      <p className="ask">What’s left on checkout?</p>
      <p className="tool"><Check size={14} />update_task · Patch the payment form → Done</p>
      <p>That was the last step: Fix checkout flow is done.</p>
    </div> : <div className="mini-board">
      <div><b><Columns3 size={16} />In progress</b><span className="drop-target" /></div>
      <div><b><Check size={17} />Done</b><span className="drop-target" /></div>
      <div className="moving-card">
        <span><Layers size={15} />Studio</span>Review design brief
        <MousePointer2 size={32} fill="#29243d" color="white" />
      </div>
    </div>}
  </div>
}

function Features() {
  const [current, setCurrent] = useState(0)
  const [expanded, setExpanded] = useState(true)
  return <section className="feature-section" id="how">
    <div className="feature-copy">
      <h2 className="section-title">How it stays in step.</h2>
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

const plans = [
  { name: 'Self-hosted', price: 'Free', text: 'Everything Duskboard does, on your own server: one small container, free software under the AGPL-3.0.',
    action: 'Run it with Docker', href: repo + '#run-it-with-docker' },
  { name: 'Personal', price: '$6', text: 'No server to run. Your board on every device over HTTPS, with backups and updates done for you.',
    action: 'Start free trial', href: trial },
  { name: 'Team', price: '$29', text: 'One shared workspace for up to 10 people, at one flat price.', action: 'Start free trial', href: trial },
]

function Pricing() {
  return <section className="pricing" id="pricing">
    <h2 className="section-title">Free to run yourself,<br />or hosted for you.</h2>
    <div className="plans">{plans.map(({ name, price, text, action, href }) => <article key={name} className="plan">
      <h3>{name}</h3>
      <p className="price"><b>{price}</b>{price !== 'Free' && ' a month'}</p>
      <p>{text}</p>
      <a className={name === 'Personal' ? 'start-button' : 'try-button'} href={href}
        aria-label={action + ', ' + name}>{action}<ArrowRight size={17} /></a>
    </article>)}</div>
    <p className="pricing-note">Hosted plans start with 7 days free, no credit card. No charge per repo or for AI use: your own
      assistant does the work.</p>
  </section>
}

const questions = [
  ['Which AI assistants work with it?', 'Any MCP client, such as Claude Code, Codex and Claude Desktop. Claude on the web and on your phone connects by signing in to your board. Agents that only read files can follow the plan in TODO.md.'],
  ['How do the repo files stay in step?', 'The desktop app syncs every repo on your computer while it’s open, and the MCP server syncs the repo its session works in. Teams get a .duskboard/TODO.md in each clone instead, which Git ignores, so the board never changes what anyone commits.'],
  ['Does Duskboard run an AI model?', 'No. Your own assistant does the work, so Duskboard never charges for AI use.'],
  ['Can I use it on my phone?', 'Yes. Open your board in the browser and add it to your home screen. Swipe between columns, or use the list and the calendar.'],
  ['Can I move from hosted to my own server?', 'Yes. Download your workspace’s database from Settings and run it in the free self-hosted image.'],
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
    root.current?.querySelectorAll('.feature-section, .pricing, .questions, .closing').forEach(section => observer.observe(section))
    return () => observer.disconnect()
  }, [])

  return <div className="landing" id="top" ref={root}>
    <main>
      <div className="intro">
        <Panorama />
        <Header />
        <div className="pitch">
          <h1>One board across<br />every repo.</h1>
          <p>Your AI agents read the plan in each repo’s TODO.md. You read it on your phone. Duskboard keeps them the same.</p>
          <div className="pitch-actions">
            <GetStarted />
            <a href="#demo" className="try-button"><Play size={16} fill="currentColor" />Try live demo</a>
          </div>
          <small className="trial-note">7 days free · No credit card</small>
        </div>
      </div>
      <Demo />
      <Features />
      <Pricing />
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
      <a href={board}>Sign in <ArrowUpRight size={16} /></a>
    </footer>
  </div>
}
