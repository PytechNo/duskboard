import { BoardShot } from './scenes/BoardShot'
import { AgentPanel, TodoFile } from './scenes/Panels'
import { PhoneShot, Swipe } from './scenes/PhoneShot'
import { Label, Loop, show } from './scenes/Motion'

function Desktop({ frame }: { frame: number }) {
  return <div className="desktop">
    <div className="pair">
      <AgentPanel frame={frame} />
      <TodoFile frame={frame} update={222} tick={297} />
    </div>
    <BoardShot frame={frame} land={135} tick={324} />
    <PhoneShot freeze={frame === 0} />
    <div className="labels">
      <Label text="Your agent updates the board" opacity={show(frame, 87, 150)} />
      <Label text="Every device, within a second" opacity={show(frame, 150, 210)} />
      <Label text="And the plan in the repo" opacity={show(frame, 210, 270)} />
      <Label text="Tick a box in the file. The board follows." opacity={show(frame, 270, 405)} />
    </div>
  </div>
}

function Mobile({ frame }: { frame: number }) {
  return <div className="mobile">
    <AgentPanel frame={frame} small />
    <Swipe frame={frame} land={132} compact />
    <div className="labels">
      <Label text="On your phone, within a second" opacity={show(frame, 90, 165)} />
      <Label text="And in the repo’s TODO.md" opacity={show(frame, 165, 259)} />
    </div>
    <TodoFile frame={frame} update={177} mode="band" />
  </div>
}

export const HeroDesktop = () => <Loop scene={Desktop} />
export const HeroPhone = () => <Loop scene={Mobile} />
