// One beat at 100 BPM is 18 frames. Keep picture edits on the beat and allow speech to bridge cuts.
export const fps = 30
const beat = 18
export const cut = {
  reveal: 8 * beat,
  agent: 12 * beat,
  phone: 26 * beat,
  email: 33 * beat,
  diff: 38 * beat,
  file: 43 * beat,
  tour: 52 * beat,
  price: 61 * beat,
  assistant: 68 * beat,
  end: 74 * beat,
  finish: 80 * beat,
}
export const phoneFrames = cut.file - cut.phone
export const filmSeconds = cut.finish / fps
export const filmPhoneFile = 'film-phone-' + phoneFrames + '.mp4'
