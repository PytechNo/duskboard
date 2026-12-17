import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSrt, serializeSrt } from '@remotion/captions'
import { feed, film, tall } from '../video/captions'
import { storyPlan, today } from '../video/plan'
import { cut, filmSeconds, fps, phoneFrames } from '../video/timing'

test('the story moves checkout first, then reflects the separate edit from the file', () => {
  const open = storyPlan()
  const checkout = open.tasks.find(t => t.id === 'fix')!
  assert.equal(checkout.status, 'In progress')
  assert.deepEqual(checkout.items.map(item => item.checked), [true, false])
  assert.deepEqual(storyPlan('patched').tasks[0].items.map(item => item.checked), [true, true])
  const done = storyPlan('done')
  const first = done.tasks.find(t => t.status === 'Done')!
  assert.equal(first.id, checkout.id)
  assert.equal(first.completed, today)
  assert.deepEqual(storyPlan('images').tasks.find(t => t.id === 'home')!.items.map(item => item.checked), [true, true, false])
  assert.equal(storyPlan('email').tasks.find(t => t.id === 'copy')!.status, 'In progress')
  const tour = storyPlan('tour')
  assert.equal(tour.tasks.find(t => t.id === 'copy')!.status, 'In progress')
  assert.equal(tour.tasks.find(t => t.id === 'home')!.items[1].checked, true)
  assert.deepEqual(storyPlan(), open)
})

test('captions fit the cuts, read under 20 characters per second and round-trip through SRT', () => {
  for (const [track, duration] of [[film, filmSeconds * 1000], [tall, 15000], [feed, 30000]] as const) {
    let previous = 0
    for (const { startMs, endMs, text } of track) {
      assert.ok(startMs >= previous && endMs > startMs && endMs <= duration)
      assert.ok(text.length * 1000 / (endMs - startMs) < 20)
      assert.ok(text.split('\n').length <= 2)
      previous = endMs
    }
    const srt = serializeSrt({ lines: track.map(cue => [cue]) })
    const parsed = parseSrt({ input: srt, strict: true })
    assert.deepEqual(parsed.captions.map(({ startMs, endMs, text }) => ({ startMs, endMs, text })),
      track.map(({ startMs, endMs, text }) => ({ startMs, endMs, text })))
  }
})

test('the launch narration follows the 48-second picture with a one-beat music tail', () => {
  assert.equal(cut.finish, 48 * fps)
  assert.equal(phoneFrames, cut.file - cut.phone)
  let previous = 0
  for (const { startMs, endMs } of film) {
    assert.equal(startMs, previous)
    assert.ok(endMs - startMs <= 4200)
    previous = endMs
  }
  assert.equal(filmSeconds * 1000 - previous, 600)
  const words = film.map(cue => cue.text).join(' ').split(/\s+/).length
  const wpm = words * 60000 / previous
  assert.ok(wpm >= 135 && wpm <= 165)
})
