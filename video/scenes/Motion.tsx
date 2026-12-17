import { useEffect, useState, type ReactNode } from 'react'
import { AbsoluteFill, cancelRender, continueRender, delayRender, Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion'

export const enter = Easing.bezier(.2, .7, .2, 1)
export const exit = Easing.bezier(.3, 0, .8, .15)
export const move = Easing.bezier(.2, 0, 0, 1)
export const glide = Easing.bezier(.45, 0, .25, 1)
export const progress = (frame: number, start: number, duration = 15, easing = move) =>
  frame < start ? 0 : interpolate(frame, [start, start + duration], [0, 1], { easing, extrapolateRight: 'clamp' })
export const show = (frame: number, start: number, end: number) =>
  progress(frame, start, 10, enter) * (1 - progress(frame, end - 10, 10, exit))

export function Stage({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  const [handle] = useState(() => delayRender('Geist variable font'))
  useEffect(() => {
    document.fonts.load('610 24px Geist').then(faces => {
      if (!faces.length) throw new Error('Geist did not load')
      return document.fonts.ready
    }).then(() => continueRender(handle)).catch(cancelRender)
  }, [handle])
  return <AbsoluteFill className={'stage' + (dark ? ' night' : '')}>{children}</AbsoluteFill>
}

// Reuse the actual opening scene. The final encoded frame has no contribution from the closing state.
export function Loop({ scene: Scene }: { scene: (props: { frame: number }) => ReactNode }) {
  const frame = useCurrentFrame()
  const { durationInFrames } = useVideoConfig()
  const mix = progress(frame, durationInFrames - 15, 14, glide)
  return <Stage>
    <Scene frame={frame} />
    {mix > 0 && <AbsoluteFill className="stage" style={{ opacity: mix }}><Scene frame={0} /></AbsoluteFill>}
  </Stage>
}

export function Pulse({ frame }: { frame: number }) {
  if (frame < 0 || frame >= 9) return null
  const t = progress(frame, 0, 9, enter)
  return <div className="pulse" style={{ inset: -2 - 7 * t, opacity: 1 - t }} />
}

export function Label({ text, opacity }: { text: string; opacity: number }) {
  return <div className="label" style={{ opacity, transform: 'translateY(' + (1 - opacity) * 8 + 'px)' }}>{text}</div>
}
