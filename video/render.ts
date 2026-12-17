import { serializeSrt } from '@remotion/captions'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { film } from './captions'
import { cut, filmPhoneFile, filmSeconds, fps } from './timing'
import { clips, encodeHero, ffmpeg, output } from './encode'

const cli = join(dirname(createRequire(import.meta.url).resolve('@remotion/cli/package.json')), 'remotion-cli.js')
const masters = output + '/masters'
const privateDir = 'video/assets/private'
for (const dir of [clips, masters, privateDir]) mkdirSync(dir, { recursive: true })

function render(id: string, file: string, scale: number, crf = 16) {
  execFileSync(process.execPath, [cli, 'render', 'video/index.ts', id, file, '--public-dir=' + clips, '--scale=' + scale,
    '--codec=h264', '--crf=' + crf, '--muted', '--concurrency=4'], { stdio: 'inherit' })
}

const time = (ms: number) => new Date(ms).toISOString().slice(14, 21)
function script() {
  writeFileSync(output + '/duskboard-film.srt', serializeSrt({ lines: film.map(cue => [cue]) }) + '\n')
  const lines = film.map(c => time(c.startMs) + ' – ' + time(c.endMs) + '    ' + c.text.replaceAll('\n', ' '))
  const breaks = new Set([cut.agent, cut.email, cut.file, cut.tour, cut.price, cut.end])
  const read = film.map(c => (breaks.has(c.startMs * fps / 1000) ? '\n\n' : c.startMs ? ' ' : '') +
    c.text.replaceAll('\n', ' ')).join('')
  writeFileSync(output + '/narration.txt', [
    'Duskboard  /  ' + filmSeconds + '-second launch film', '',
    'Read the lines as one conversation at about 150 words per minute. The times mark picture cues.',
    'Ask “Which ones?” with curiosity. Give “Try the reverse” a short pause before the next instruction.',
    'Say “em see pee”, “to-do dot em dee”, “six dollars” and “ay eye”.',
    'Start at zero and leave the last beat to the music.', '',
    'Recording script', '', read, '', 'Picture cues', '',
    ...lines, time(film.at(-1)!.endMs) + ' – ' + time(filmSeconds * 1000) + '    [Music only]', '',
  ].join('\n'))
}

// Keep the picture master untouched so a time-aligned recording can be mixed in without re-rendering any frames.
function mix(name: string, seconds: number) {
  const music = privateDir + '/music-' + seconds + '.wav'
  const voice = privateDir + '/voice.wav'
  if (!existsSync(music)) throw new Error('Run npm run video:music to create ' + music + '. The silent master is in ' + masters)
  const narration = name === 'duskboard-film' && existsSync(voice)
  const input = ['-i', music, ...(narration ? ['-i', voice] : [])]
  const source = narration ? '[0:a]volume=-12dB[bed];[bed][1:a]amix=inputs=2:duration=first:normalize=0,' : '[0:a]'
  const target = 'loudnorm=I=-14:TP=-1.8:LRA=11'
  const analysis = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...input, '-filter_complex',
    source + target + ':print_format=json', '-f', 'null', '-'], { encoding: 'utf8' })
  if (analysis.status !== 0) throw analysis.error ?? new Error(analysis.stderr)
  const levels = JSON.parse(analysis.stderr.slice(analysis.stderr.lastIndexOf('{'), analysis.stderr.lastIndexOf('}') + 1))
  const filter = source + target + ':measured_I=' + levels.input_i + ':measured_TP=' + levels.input_tp +
    ':measured_LRA=' + levels.input_lra + ':measured_thresh=' + levels.input_thresh + ':offset=' + levels.target_offset +
    ':linear=true[mix]'
  ffmpeg(...input, '-i', masters + '/' + name + '.mp4', '-filter_complex', filter, '-map', (narration ? '2' : '1') + ':v',
    '-map', '[mix]', '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000', '-b:a', '192k', '-movflags', '+faststart',
    '-t', String(seconds), output + '/' + name + '.mp4')
}

for (const id of process.argv.slice(2)) {
  if (id === 'PhoneClip' || id === 'FilmPhone') {
    render(id, join(clips, id === 'PhoneClip' ? 'phone.mp4' : filmPhoneFile), 3)
  } else if (id === 'HeroDesktop' || id === 'HeroPhone') {
    const desktop = id === 'HeroDesktop'
    if (desktop && !existsSync(clips + '/phone.mp4')) render('PhoneClip', clips + '/phone.mp4', 3)
    const device = desktop ? 'desktop' : 'phone'
    render(id, output + '/hero-' + device + '-master.mp4', desktop ? 1.5 : 3)
    encodeHero(device)
  } else if (id === 'Film' || id === 'MixFilm') {
    if (id === 'Film') {
      const phone = join(clips, filmPhoneFile)
      if (!existsSync(phone)) render('FilmPhone', phone, 3)
      render(id, masters + '/duskboard-film.mp4', 1.5, 18)
    }
    script()
    mix('duskboard-film', filmSeconds)
    const board = cut.tour + 41
    const stills = [cut.reveal - 6, board, cut.phone + 82, cut.file + 136, cut.end + 84]
    for (const [index, frame] of stills.entries()) {
      // Extend the gradient above and below the wide board instead of cropping its sidebar.
      const filter = frame === board
        ? 'scale=1270:714:flags=lanczos,pad=1270:760:0:23,fillborders=top=23:bottom=23:mode=smear'
        : 'scale=-2:760:flags=lanczos,crop=1270:760'
      ffmpeg('-ss', String(frame / fps), '-i', masters + '/duskboard-film.mp4', '-frames:v', '1',
        '-vf', filter, output + '/ph-' + (index + 1) + '.png')
    }
  } else if (['TeaserTall', 'TeaserFeed', 'MixTall', 'MixFeed'].includes(id)) {
    const tall = id.endsWith('Tall')
    const name = 'duskboard-teaser-' + (tall ? '9x16' : '4x5')
    if (id.startsWith('Teaser')) render(id, masters + '/' + name + '.mp4', tall ? 3 : 2.5, 18)
    mix(name, tall ? 15 : 30)
  } else throw new Error('Unknown composition ' + id)
}
