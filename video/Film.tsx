import { ArrowRight, Cloud, FileText, MousePointer2, Server, Terminal } from 'lucide-react'
import { Sequence, useCurrentFrame } from 'remotion'
import { film } from './captions'
import { Logotype } from '../src/Logotype'
import { storyPlan } from './plan'
import { cut } from './timing'
import { BoardShot, Columns, Tasks, Views } from './scenes/BoardShot'
import { enter, glide, progress, Pulse, show, Stage } from './scenes/Motion'
import { AgentPanel, TodoFile, typed } from './scenes/Panels'
import { PhoneShot } from './scenes/PhoneShot'
import { Captions, EndCard, Horizon } from './scenes/Titles'

const files = [
  ['api'],
  ['shop', 'Design homepage', 'Sketch layout', 'Choose images', 'Check mobile'],
  ['launch-kit', 'Get final approval', 'Review the copy', 'Send for approval'],
  ['website', 'Audit page titles', 'Check the home page', 'Review the links'],
]
const jobs = ['Check the health route', 'Validate order IDs', 'Test invalid coupons', 'Update API examples', 'Run the test suite']

function arrive(frame: number, start = 0, distance = 24) {
  const t = progress(frame, start, 16, enter)
  return { opacity: t, transform: 'translateY(' + distance * (1 - t) + 'px)' }
}

function Editors({ frame }: { frame: number }) {
  const pull = progress(frame, 65, 39, glide)
  return <div className="editors" style={{ transform: 'scale(' + (2.07 - pull * 1.07) + ')',
    left: 84 + 5 * pull, top: 30 + 30 * pull }}>
    {files.map(([repo, title, ...steps], i) => <div key={repo} className="todo window"
      style={i ? arrive(frame, 69 + i * 8, 52) : undefined}>
      <div className="panel-head"><FileText />{repo}/TODO.md<Pulse frame={frame - (96 + i * 10)} /></div>
      <div className="code">
        {!i ? jobs.map((job, index) => {
          const tick = frame - (5 + index * 13)
          return <div key={job} style={{ color: tick < 0 ? '#211935' : '#6043d9' }}>
            - [{tick < 0 ? ' ' : 'x'}] {job}<Pulse frame={tick} />
          </div>
        }) : <>
          <strong>## {title}</strong>
          <div>Status: <em>{i === 2 ? 'Waiting' : i === 3 ? 'To do' : 'In progress'}</em></div>
          {steps.map((step, n) => <div key={step}>- <b>[{!n && i === 1 ? 'x' : ' '}]</b> {step}</div>)}
        </>}
      </div>
    </div>)}
  </div>
}

function AgentSequence({ frame }: { frame: number }) {
  // Track the lookup and the prompt on the left, then follow the update across the board.
  const read = progress(frame, 14, 100, glide)
  const prompt = progress(frame, 93, 92, glide)
  const follow = progress(frame, 183, 51, glide)
  const scale = 1 + .35 * read + .14 * prompt - .05 * follow
  const x = 12 * read - 611 * follow
  const y = 14 * read - 42 * prompt
  return <div className="film-agent" style={{ transform: `translate(${x}px, ${y}px) scale(${scale})` }}>
    <div style={{ ...arrive(frame), opacity: show(frame, 0, 220) }}><AgentPanel frame={frame - 78} film /></div>
    <div style={arrive(frame, 8, 58)}>
      <BoardShot frame={frame} land={cut.phone - cut.agent - 9} />
    </div>
  </div>
}

function Diff({ frame }: { frame: number }) {
  return <div className="window agent diff" style={arrive(frame, 0, 42)}>
    <div className="panel-head"><Terminal />Terminal</div>
    <div className="prompt"><b>&gt;</b> {typed('git diff shop/TODO.md', frame, 2, 24)}{frame < 27 && <i />}</div>
    <div style={arrive(frame, 28, 8)}> ## Write launch email</div>
    <div className="minus" style={arrive(frame, 40, 8)}>-Status: To do</div>
    <div className="plus" style={arrive(frame, 53, 8)}>+Status: In progress<Pulse frame={frame - 65} /></div>
  </div>
}

function OnPhone() {
  const frame = useCurrentFrame()
  const email = frame - (cut.email - cut.phone)
  const diff = frame - (cut.diff - cut.phone)
  const zoom = progress(frame, 39, 78, glide)
  return <div className="film-phone">
    {diff >= 0 ? <Diff frame={diff} /> : email >= 0 ?
      <div className="phone-title">
        <div style={arrive(email)}>To do</div>
        <div className="next-status" style={arrive(email, 43)}><ArrowRight />In progress</div>
      </div> :
      <div className="phone-title">
        <div style={arrive(frame, 3)}>On your phone,</div>
        <div className="next-status" style={arrive(frame, 30)}>within a second.</div>
      </div>}
    <div style={{ ...arrive(frame, 0, 260), transformOrigin: '50% 32%' }}>
      <div style={{ transform: 'scale(' + (.93 + zoom * .13) + ')' }}><PhoneShot film /></div>
    </div>
  </div>
}

// Give the file edit and the resulting board update distinct beats. Neither is a device latency claim.
function ReverseSync({ frame }: { frame: number }) {
  const tick = 65, sync = 108
  const plan = storyPlan(frame < sync ? 'email' : 'tour')
  plan.tasks = plan.tasks.filter(task => task.id === 'home')
  const [home] = plan.tasks
  const delta = progress(frame, 12, 119, glide)
  const flow = progress(frame, tick + 7, 30, glide)
  return <div className="reverse" style={{ transform: 'translateX(' + (42 - delta * 84) + 'px)' }}>
    <div style={arrive(frame)}><TodoFile frame={frame} update={0} mode="images" tick={tick} /></div>
    <div className="connection" style={{ opacity: progress(frame, tick, 10) }}>
      <div style={{ width: flow * 100 + '%' }} />
      <ArrowRight style={{ opacity: progress(frame, sync - 10, 10) }} />
    </div>
    <div className="proof window" style={arrive(frame, 17, 40)}>
      <Tasks key={String(frame >= sync)} plan={plan}>
        <Columns plan={plan} columns={['In progress']} />
      </Tasks>
      <div className="proof-steps">{home.items.map((item, i) =>
        <span key={item.text}><b style={{ transform: 'scaleX(' + (i === 1 ? progress(frame, sync, 16) : Number(item.checked)) + ')' }} /></span>
      )}</div>
      <Pulse frame={frame - sync} />
    </div>
  </div>
}

function Tour({ frame }: { frame: number }) {
  const pull = progress(frame, 0, 40, glide)
  const list = 78, calendar = 120
  const view = frame < list ? 'Board' : frame < calendar ? 'List' : 'Calendar'
  const first = progress(frame, list - 24, 18, glide)
  const second = progress(frame, calendar - 24, 18, glide)
  return <div className="tour" style={{ transform: 'scale(' + (1.58 - pull * .58) + ')' }}>
    <Views view={view} />
    <div className="pointer" style={{ opacity: show(frame, 43, 149), left: 298 + 96 * first + 97 * second,
      top: 39 + 66 * (1 - first) - 15 * Math.sin(Math.PI * (first + second)) }}>
      <Pulse frame={frame - (frame < calendar ? list : calendar)} />
      <MousePointer2 size={34} fill="#211935" stroke="white" />
    </div>
  </div>
}

function Pricing({ frame }: { frame: number }) {
  const assistant = frame - (cut.assistant - cut.price)
  return <div className="pricing-cut">
    <div className="wordmark" style={arrive(frame)}><Logotype /></div>
    {assistant < 0 ? <div className="offers">
      <div className="offer window" style={arrive(frame, 6, 55)}>
        <div><Server />Self-hosted</div>
        <strong style={arrive(frame, 22)}>Free</strong>
        <span style={arrive(frame, 35)}>AGPL-3.0</span>
      </div>
      <div className="offer window" style={arrive(frame, 51, 55)}>
        <div><Cloud />Hosted Personal</div>
        <strong style={arrive(frame, 71)}>$6</strong>
        <span style={arrive(frame, 83)}>a month</span>
      </div>
    </div> : <div className="own-assistant">
      <div>{['Claude Code', 'Codex', 'Claude Desktop'].map((name, i) =>
        <span key={name} style={arrive(assistant, i * 11)}>{name}</span>)}</div>
      <h1 style={arrive(assistant, 43)}>No AI charges.</h1>
      <p style={arrive(assistant, 64)}>Use your own MCP client.</p>
    </div>}
  </div>
}

export function Film() {
  const frame = useCurrentFrame()
  const reveal = frame >= cut.reveal && frame < cut.agent
  const end = frame >= cut.end
  const brandFrame = frame - (end ? cut.end : cut.reveal)
  return <Stage dark={reveal || end}>
    {frame < cut.reveal && <Editors frame={frame} />}
    {(reveal || end) && <><Horizon frame={brandFrame} /><EndCard frame={brandFrame} reveal={reveal} /></>}
    {frame >= cut.agent && frame < cut.phone && <AgentSequence frame={frame - cut.agent} />}
    <Sequence from={cut.phone} durationInFrames={cut.file - cut.phone} layout="none"><OnPhone /></Sequence>
    {frame >= cut.file && frame < cut.tour && <ReverseSync frame={frame - cut.file} />}
    {frame >= cut.tour && frame < cut.price && <Tour frame={frame - cut.tour} />}
    {frame >= cut.price && !end && <Pricing frame={frame - cut.price} />}
    <Captions frame={frame} cues={film} />
  </Stage>
}
