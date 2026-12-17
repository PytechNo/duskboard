import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight, ArrowUpRight, Bot, Check, ChevronDown, Columns3, FileText, Layers, Menu, Minus, MousePointer2, Play, Plus,
  Pause, RotateCcw, Smartphone, X,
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

const phoneWidth = '(max-width: 767px)'
const reducedMotion = '(prefers-reduced-motion: reduce)'
const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection
const posterOnly = () => matchMedia(reducedMotion).matches || !!connection?.saveData

function HeroVideo() {
  const video = useRef<HTMLVideoElement>(null)
  const [phone, setPhone] = useState(() => matchMedia(phoneWidth).matches)
  const [playing, setPlaying] = useState(false)
  const [fallback, setFallback] = useState(false)
  const [restricted, setRestricted] = useState(posterOnly)
  const manual = useRef<'play' | 'pause' | undefined>(undefined)
  const base = (location.protocol === 'file:' ? './media/' : '/media/') + (phone ? 'hero-phone-v1' : 'hero-desktop-v1')

  function play(player: HTMLVideoElement) {
    player.play().catch(error => {
      // An intentional pause can interrupt a pending play. Only block retries for a genuine playback failure.
      if (player === video.current && error.name === 'NotAllowedError') {
        manual.current = 'pause'
        setPlaying(false)
      }
    })
  }

  useEffect(() => {
    const width = matchMedia(phoneWidth)
    const motion = matchMedia(reducedMotion)
    const resize = () => setPhone(width.matches)
    const preference = () => {
      if (posterOnly() && manual.current === 'play') manual.current = undefined
      setRestricted(posterOnly())
    }
    width.addEventListener('change', resize)
    motion.addEventListener('change', preference)
    connection?.addEventListener('change', preference)
    return () => {
      width.removeEventListener('change', resize)
      motion.removeEventListener('change', preference)
      connection?.removeEventListener('change', preference)
    }
  }, [])

  useEffect(() => {
    const player = video.current!
    setPlaying(false)
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && (manual.current === 'play' || (!manual.current && !restricted))) play(player)
      else player.pause()
    })
    observer.observe(player)
    return () => { observer.disconnect(); player.pause() }
  }, [phone, restricted, fallback])

  return <div className="hero-video">
    <video key={base + fallback} ref={video} muted loop playsInline preload={restricted ? 'none' : 'metadata'}
      poster={base + '.webp'} aria-describedby="hero-video-text"
      onError={event => {
        // Some browsers advertise AV1 but fail to decode the first frames, after source selection has finished.
        if (event.currentTarget.currentSrc.endsWith('.av1.mp4')) setFallback(true)
        setPlaying(false)
      }}
      onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}>
      {!fallback && <source src={base + '.av1.mp4'} type='video/mp4; codecs="av01.0.08M.08"' />}
      <source src={base + '.h264.mp4'} type={phone ? 'video/mp4; codecs="avc1.640028"' : 'video/mp4; codecs="avc1.640032"'} />
    </video>
    <button className="video-toggle" type="button" aria-label={playing ? 'Pause the video' : 'Play the video'}
      onClick={() => {
        const player = video.current!
        manual.current = player.paused ? 'play' : 'pause'
        if (player.paused) play(player)
        else player.pause()
      }}>
      {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
    </button>
    <p id="hero-video-text" className="sr-only">
      An AI agent marks “Fix checkout flow” done. The card moves to Done on the board and on a phone, and the repo’s
      TODO.md updates.{!phone && ' Then a box ticked in TODO.md updates the board.'}
    </p>
  </div>
}

function Demo() {
  const [plan, setPlan] = useState(samplePlan)
  const [revision, setRevision] = useState(0)
  const [ready, setReady] = useState(location.hash === '#demo')
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ready) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setReady(true)
    }, { rootMargin: '300px' })
    observer.observe(container.current!)
    return () => observer.disconnect()
  }, [ready])
  return <section className="demo" id="demo" aria-label="Interactive demo" aria-describedby="sample-note">
    <h2 className="section-title">Try the board yourself</h2>
    <div className="live-board" ref={container}>
      {ready ? <Workspace key={revision} startingPlan={plan} preview /> : <div className="app" />}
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
      <HeroVideo />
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
