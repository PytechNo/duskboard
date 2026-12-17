import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'

// VIDEO_OUT in a local .env sends masters and exports to another disk. Studio reads the phone clips, so they stay local.
if (existsSync('.env')) process.loadEnvFile()
export const output = process.env.VIDEO_OUT || 'out/video'
export const clips = 'out/video/clips'
export function ffmpeg(...args: string[]) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })
}

export function encodeHero(device: 'desktop' | 'phone') {
  const desktop = device === 'desktop'
  const master = output + '/hero-' + device + '-master.mp4'
  const stem = 'public/media/hero-' + device + '-v1'
  // Convert the full-range master before encoding. Some hardware decoders clip pale board borders otherwise.
  const color = 'in_range=auto:out_range=tv:out_color_matrix=bt709'
  const input = ['-i', master, '-an', '-vf', 'fps=30,scale=' + color]
  const web = ['-g', '60', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-colorspace', 'bt709',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart']
  mkdirSync('public/media', { recursive: true })
  ffmpeg(...input, '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'slow', '-crf', desktop ? '23' : '24',
    '-maxrate', desktop ? '3M' : '2M', '-bufsize', desktop ? '6M' : '4M', ...web, stem + '.h264.mp4')
  ffmpeg('-i', stem + '.h264.mp4', '-frames:v', '1', '-c:v', 'libwebp', '-quality', '80', stem + '.webp')
  ffmpeg(...input, '-c:v', 'libsvtav1', '-preset', '4', '-crf', desktop ? '42' : '43', ...web, stem + '.av1.mp4')
  const size = statSync(stem + '.h264.mp4').size
  if (size > (desktop ? 3_000_000 : 1_500_000) || statSync(stem + '.av1.mp4').size >= size)
    throw new Error('Review hero encoding budget for ' + device)
  if (desktop) ffmpeg('-i', master, '-an', '-vf', 'scale=1280:-2:flags=lanczos:' + color + ',fps=30', '-c:v', 'libx264',
    '-profile:v', 'high', '-preset', 'slow', '-crf', '26', ...web, output + '/duskboard-readme.mp4')
}
