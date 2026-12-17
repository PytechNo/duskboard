import type { Caption } from '@remotion/captions'
import { ArrowRight } from 'lucide-react'
import { Logotype } from '../../src/Logotype'
import { enter, glide, progress } from './Motion'

export function Captions({ frame, cues }: { frame: number; cues: Caption[] }) {
  const time = frame * 1000 / 30
  const cue = cues.find(c => c.startMs <= time && c.endMs > time)
  return cue && <div className="captions"><div>{cue.text}</div></div>
}

export function Horizon({ frame }: { frame?: number }) {
  const rise = frame === undefined ? 1 : progress(frame, 0, 76, glide)
  return <div className="horizon">
    <div className="sun-disc" style={{ transform: 'translateY(' + (1 - rise) * 124 + 'px)' }} />
    <svg viewBox="0 0 1280 250" preserveAspectRatio="none" style={{ transform: 'translateY(' + (1 - rise) * 42 + 'px)' }}>
      <path d="M0 100L95 83 170 109 280 54 444 122 548 86 649 100 830 32 950 98 1130 52 1280 90V250H0Z" fill="#8e7ae8" />
      <path d="M0 93L125 147 246 135 351 162 503 127 656 179 813 116 924 142 1080 87 1280 116V250H0Z" fill="#5b49ad" />
      <path d="M0 145Q215 231 388 191T792 193Q978 224 1280 126V250H0Z" fill="#352859" />
    </svg>
  </div>
}

export function EndCard({ frame, reveal = false, social = false }: { frame: number; reveal?: boolean; social?: boolean }) {
  const rise = progress(frame, 0, 17, enter)
  const details = progress(frame, 12, 16, enter)
  return <div className={'end-card' + (reveal ? ' reveal' : '') + (social ? ' social-end' : '')}>
    <div className="wordmark" style={{ opacity: rise, transform: 'translateY(' + (1 - rise) * 24 + 'px)' }}><Logotype /></div>
    {!reveal && <div className="end-details" style={{ opacity: details, transform: 'translateY(' + (1 - details) * 20 + 'px)' }}>
      <div>duskboard.app</div>
      {!social && <div className="trial-button" style={{ opacity: progress(frame, 28) }}>Start free trial <ArrowRight /></div>}
      <div className="trial-copy" style={{ opacity: social ? 1 : progress(frame, 43) }}>{social ? '7 days free' : '7 days free · No credit card'}</div>
    </div>}
  </div>
}

export function Trust({ frame, charges = false }: { frame: number; charges?: boolean }) {
  const t = progress(frame, 0, 15, enter)
  return <div className="trust" style={{ opacity: t, transform: 'translateY(' + 18 * (1 - t) + 'px)' }}>
    <div className="wordmark"><Logotype /></div>
    {charges ? <><h1>No AI charges.</h1><p>Your own assistant does the work.</p></> :
      <h1>Free to self-host.<br /><span>Hosted from $6 a month.</span></h1>}
  </div>
}
