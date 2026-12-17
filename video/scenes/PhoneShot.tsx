import { Freeze, OffthreadVideo, staticFile, useCurrentFrame } from 'remotion'
import { Logotype } from '../../src/Logotype'
import { storyPlan } from '../plan'
import { cut, filmPhoneFile } from '../timing'
import { CardCopy, Columns, Tabs, Tasks } from './BoardShot'
import { enter, glide, progress, Pulse, show, Stage } from './Motion'

// Swipe whole columns, so the incoming card always has a full-size slot of its own.
export function Swipe({ frame, land, back = Infinity, tick = Infinity, email = false, compact = false }: {
  frame: number; land: number; back?: number; tick?: number; email?: boolean; compact?: boolean
}) {
  const done = frame >= land
  const step = email ? done ? 'email' : 'done' : frame >= tick ? 'images' : done ? 'done' : frame >= land - 24 ? 'patched' : 'open'
  const plan = storyPlan(step)
  const swipe = progress(frame, land - 24, 16, glide) - progress(frame, back, 16, glide)
  const slide = progress(frame, land - 32, 14, glide)
  const arrive = progress(frame, land - 12, 12, enter)
  const dragging = email && frame >= land - 38 && !done
  const distance = Math.sin(Math.PI * slide)
  const style = { transform: 'translateX(' + (-100 * swipe) + '%)' }
  const shift = compact ? 130 : 248
  return <div className={'swipe' + (compact ? ' compact' : '')}>
    <Tasks plan={plan} key={step}>
      <div className={'swipe-page' + (dragging || (!done && slide > 0) ? ' lifted' : '')} style={style}>
        <Columns plan={plan} columns={[email ? 'To do' : 'In progress']} limit={compact ? 1 : 3} />
        <div className="target"><Pulse frame={frame - tick} /></div>
      </div>
      <div className="swipe-page" style={{ ...style, left: '100%', '--incoming': (done ? 0 : arrive * shift) + 'px' } as React.CSSProperties}>
        <Columns plan={plan} columns={[email ? 'In progress' : 'Done']} limit={compact ? 1 : 3} />
      </div>
      {!done && !email && slide > 0 && slide < 1 && <CardCopy plan={plan} id="fix" style={{
        opacity: 1 - slide, transform: 'translate(' + (slide * 75) + '%, ' + (-distance * 13) + 'px)' }} />}
      {!done && !email && arrive > 0 && <CardCopy plan={plan} id="fix" style={{
        opacity: arrive, transform: 'translateY(' + ((arrive - 1) * 50) + 'px)' }} />}
      {dragging && <CardCopy plan={plan} id="copy" style={{ transform: 'translate(' + distance * 39 + 'px,' +
        (Math.sin(swipe * Math.PI) * 75 - distance * 21) + 'px) rotate(' + (distance * 3) + 'deg)' }} />}
      {email && <div className="finger" style={{ opacity: show(frame, land - 48, land + 9), left: 238 + distance * 39,
        top: 203 + Math.sin(swipe * Math.PI) * 75 - distance * 21 }}><Pulse frame={frame - land + 38} /></div>}
      <div className="target"><Pulse frame={frame - land} /></div>
    </Tasks>
  </div>
}

function PhoneActions({ frame }: { frame: number }) {
  const email = cut.email - cut.phone
  const next = progress(frame, email - 18, 18, glide)
  return <div style={{ position: 'relative', height: '100%', clipPath: 'inset(0)' }}>
    {next < 1 && <div style={{ position: 'absolute', inset: 0, transform: 'translateX(' + next * 100 + '%)' }}>
      <Swipe frame={frame} land={21} />
    </div>}
    {next > 0 && <div style={{ position: 'absolute', inset: 0, transform: 'translateX(' + (next - 1) * 100 + '%)' }}>
      <Swipe frame={frame} land={email + 72} email />
    </div>}
  </div>
}

function Device({ film }: { film: boolean }) {
  const frame = useCurrentFrame()
  return <Stage><div className="device">
    <div className="wordmark"><Logotype /></div>
    <Tabs plan={storyPlan()} />
    {film ? <PhoneActions frame={frame} /> : <Swipe frame={frame} land={156} back={253} tick={330} />}
  </div></Stage>
}

export const PhoneClip = () => <Device film={false} />
export const FilmPhone = () => <Device film />

export function PhoneShot({ film = false, freeze = false }: { film?: boolean; freeze?: boolean }) {
  return <div className="phone-frame">
    <Freeze frame={0} active={freeze}>
      <OffthreadVideo muted src={staticFile(film ? filmPhoneFile : 'phone.mp4')} style={{ width: '100%', height: '100%' }} />
    </Freeze>
  </div>
}
