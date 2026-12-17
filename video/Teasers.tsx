import { useCurrentFrame } from 'remotion'
import { feed, tall } from './captions'
import { storyPlan } from './plan'
import { Columns, Tasks } from './scenes/BoardShot'
import { enter, glide, progress, Pulse, Stage } from './scenes/Motion'
import { AgentPanel, TodoFile } from './scenes/Panels'
import { Swipe } from './scenes/PhoneShot'
import { Captions, EndCard, Horizon, Trust } from './scenes/Titles'

function Projects({ frame }: { frame: number }) {
  const plan = storyPlan('done')
  const t = progress(frame, 0, 16, enter)
  return <div className="projects-crop" style={{ transform: 'translateY(' + (1 - t) * 22 + 'px)', opacity: t }}>
    <Tasks plan={plan}><Columns plan={plan} columns={['In progress', 'Done']} limit={2} /></Tasks>
  </div>
}

function FileEdit({ frame }: { frame: number }) {
  const changed = frame >= 101
  const plan = storyPlan(changed ? 'images' : 'done')
  return <div className="file-edit">
    <TodoFile mode="images" frame={frame} update={0} tick={56} />
    <div className="compact swipe">
      <Tasks key={String(changed)} plan={plan}><Columns plan={plan} columns={['In progress']} limit={1} /></Tasks>
      <div className="target"><Pulse frame={frame - 101} /></div>
    </div>
  </div>
}

function Teaser({ vertical }: { vertical: boolean }) {
  const frame = useCurrentFrame()
  const cues = vertical ? tall : feed
  const [phone, file, projects, edit, trust, end] = vertical ? [54, 180, 306, 396, 396, 396] : [72, 216, 360, 486, 666, 783]
  const zoom = progress(frame, phone, 37, glide)
  const finale = frame >= end
  return <Stage dark={finale}>
    {(vertical || finale) && <Horizon />}
    <div className={'social ' + (vertical ? 'vertical' : 'feed')}>
      <div className="safe">
        {frame < file && <div className="agent-swipe">
          <AgentPanel frame={frame + 38} small />
          <div style={{ transform: 'scale(' + (.92 + zoom * .08) + ')' }}>
            <Swipe frame={frame} land={phone + 15} compact />
          </div>
        </div>}
        {frame >= file && frame < projects && <div className="file-closeup"
          style={{ transform: 'scale(' + (.94 + .06 * progress(frame, file, 56, glide)) + ')' }}>
          <TodoFile mode="checkout" frame={frame} update={file + 34} />
        </div>}
        {frame >= projects && frame < edit && <Projects frame={frame - projects} />}
        {frame >= edit && frame < trust && <FileEdit frame={frame - edit} />}
        {frame >= trust && !finale && <Trust frame={frame - trust} />}
        {finale && <EndCard frame={frame - end} social />}
      </div>
      <Captions cues={cues} frame={frame} />
    </div>
  </Stage>
}

export const TeaserTall = () => <Teaser vertical />
export const TeaserFeed = () => <Teaser vertical={false} />
