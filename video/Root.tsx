import { Composition } from 'remotion'
import { HeroDesktop, HeroPhone } from './Hero'
import { Film } from './Film'
import { TeaserFeed, TeaserTall } from './Teasers'
import { FilmPhone, PhoneClip } from './scenes/PhoneShot'
import { cut, fps, phoneFrames } from './timing'
import './video.css'
import './teasers.css'

export function Root() {
  return <>
    <Composition id="HeroDesktop" component={HeroDesktop} width={1280} height={800} fps={30} durationInFrames={450} />
    <Composition id="HeroPhone" component={HeroPhone} width={360} height={450} fps={30} durationInFrames={360} />
    <Composition id="Film" component={Film} width={1280} height={720} fps={fps} durationInFrames={cut.finish} />
    <Composition id="TeaserTall" component={TeaserTall} width={360} height={640} fps={30} durationInFrames={450} />
    <Composition id="TeaserFeed" component={TeaserFeed} width={432} height={540} fps={30} durationInFrames={900} />
    <Composition id="PhoneClip" component={PhoneClip} width={390} height={844} fps={30} durationInFrames={450} />
    <Composition id="FilmPhone" component={FilmPhone} width={390} height={844} fps={fps} durationInFrames={phoneFrames} />
  </>
}
