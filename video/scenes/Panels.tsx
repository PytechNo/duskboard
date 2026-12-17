import { Check, FileText, Terminal } from 'lucide-react'
import { enter, glide, progress, Pulse, show } from './Motion'

export const typed = (text: string, frame: number, start: number, length: number) =>
  text.slice(0, Math.round(text.length * progress(frame, start, length, glide)))

export function AgentPanel({ frame, film = false, small = false }: { frame: number; film?: boolean; small?: boolean }) {
  const chip = progress(frame, 73, 14, enter)
  const prompt = typed('finish the checkout fix', frame, 30, film ? 47 : 30)
  const reply = film ? 102 : 59
  const commit = film ? progress(frame, 112, 14, enter) : chip
  return <div className={'agent window' + (small ? ' short' : '')}>
    <div className="panel-head"><Terminal />AI agent</div>
    {film && <div className="lookup" style={{ opacity: progress(frame, -75) }}>
      <span>› {typed('list_tasks', frame, -69, 24)}</span>
      <div style={{ opacity: progress(frame, -39) }}>Fix checkout flow · {frame < reply ? '1/2' : '2/2'}</div>
      <div style={{ opacity: progress(frame, -17) }}>[x] Reproduce on Safari</div>
      <div style={{ opacity: progress(frame, 1) }}>[{frame < reply ? ' ' : 'x'}] Patch the payment form</div>
    </div>}
    {small ? <div className="chip"><Check style={{ opacity: chip }} />
      {typed('update_task · Fix checkout flow → Done', frame, 30, 53)}{frame < 83 && <i />}</div> : <>
      <div className="prompt"><b>&gt;</b> {prompt}{frame < (film ? 77 : 60) && <i />}</div>
      <div className="reply" style={{ opacity: progress(frame, reply, 10) }}>Patched the payment form.</div>
      <div className="chip" style={{ opacity: commit, transform: 'translateY(' + (1 - commit) * 13 + 'px)' }}>
        <Check />update_task · Fix checkout flow → Done
      </div>
    </>}
  </div>
}

export function TodoFile({ frame, update, tick = Infinity, mode = 'full' }: {
  frame: number; update: number; tick?: number; mode?: 'full' | 'band' | 'checkout' | 'images'
}) {
  const done = frame >= update
  const images = frame >= tick
  const cursor = progress(frame, tick - 21, 15, glide)
  const sweep = progress(frame, update - 4, 17)
  const highlight = { backgroundImage: 'linear-gradient(90deg, #ebe5ff ' + sweep * 100 + '%, transparent 0%)',
    backgroundSize: '100% 100%', backgroundPosition: progress(frame, update + 26, 16) * 410 + 'px 0', backgroundRepeat: 'no-repeat' }
  const full = mode === 'full'
  return <div className={'todo window ' + mode}>
    <div className="panel-head"><FileText />shop/TODO.md</div>
    <div className="code">
      {full && <div className="comment">{'<!-- duskboard:start -->'}</div>}
      {mode !== 'images' && <>
        {mode !== 'band' && <strong>## Fix checkout flow</strong>}
        <div style={highlight}>Status: <em>{done ? 'Done' : 'In progress'}</em></div>
        <div>- <b>[x]</b> Reproduce on Safari</div>
        <div style={highlight}>- <b>{done ? '[x]' : '[ ]'}</b> Patch the payment form<Pulse frame={frame - update} /></div>
      </>}
      {(full || mode === 'images') && <>
        <strong>## Design homepage</strong>
        <div>Status: <em>In progress</em></div>
        <div>- <b>[x]</b> Sketch layout</div>
        <div>- <b>[{images ? 'x' : ' '}]</b> Choose images
          <span className="caret" style={{ opacity: show(frame, tick - 24, tick + 23),
            transform: 'translate(' + ((1 - cursor) * 110) + 'px, ' + ((1 - cursor) * 44 - Math.sin(cursor * Math.PI) * 13) + 'px)' }} />
          <Pulse frame={frame - tick} />
        </div>
        <div>- <b>[ ]</b> Check mobile</div>
      </>}
      {full && <div className="comment">{'<!-- duskboard:end -->'}</div>}
    </div>
  </div>
}
