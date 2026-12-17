import { test, expect } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'
import { initialPlan } from '../src/seed'
import { storageKey } from '../src/model'

const site = pathToFileURL('site/index.html').href
const seeded = pathToFileURL('dist/index.html').href

test('the hero plays in view, respects manual pause and switches to the phone cut', async ({ page }) => {
  await page.goto(site)
  const video = page.locator('.hero-video video')
  await video.scrollIntoViewIfNeeded()
  await expect(video).toHaveJSProperty('paused', false)
  await expect(video).toHaveJSProperty('muted', true)
  await expect(video).toHaveJSProperty('videoWidth', 1920)
  await page.getByRole('button', { name: 'Pause the video' }).click()
  await expect(video).toHaveJSProperty('paused', true)
  await page.locator('#faq').scrollIntoViewIfNeeded()
  await video.scrollIntoViewIfNeeded()
  await expect(page.getByRole('button', { name: 'Play the video' })).toBeVisible()
  await page.getByRole('button', { name: 'Play the video' }).press('Space')
  await expect(video).toHaveJSProperty('paused', false)
  await page.locator('#faq').scrollIntoViewIfNeeded()
  await expect(video).toHaveJSProperty('paused', true)
  await video.scrollIntoViewIfNeeded()
  await expect(video).toHaveJSProperty('paused', false)
  await page.setViewportSize({ width: 390, height: 844 })
  await video.scrollIntoViewIfNeeded()
  await expect(video).toHaveJSProperty('videoWidth', 1080)
  await expect(video).toHaveAttribute('poster', /hero-phone-v1\.webp$/)
})

test('data saver and blocked autoplay leave a usable Play button', async ({ page }) => {
  await page.addInitScript(() => {
    const connection = Object.assign(new EventTarget(), { saveData: !location.hash })
    Object.defineProperty(navigator, 'connection', { value: connection })
    const play = HTMLMediaElement.prototype.play
    let blocked = true
    HTMLMediaElement.prototype.play = function () {
      if (blocked && location.hash) {
        blocked = false
        return Promise.reject(new DOMException('autoplay blocked', 'NotAllowedError'))
      }
      return play.call(this)
    }
  })
  for (const hash of ['', '#top']) {
    await page.goto(site + hash)
    await page.reload()
    const video = page.locator('.hero-video video')
    await video.scrollIntoViewIfNeeded()
    await expect(video).toHaveAttribute('preload', hash ? 'metadata' : 'none')
    await expect(video).toHaveJSProperty('paused', true)
    await page.getByRole('button', { name: 'Play the video' }).click()
    await expect(video).toHaveJSProperty('paused', false)
  }
})

test('a decoder error after AV1 selection falls back to H.264', async ({ page }) => {
  await page.goto(site)
  await page.locator('.hero-video').scrollIntoViewIfNeeded()
  const video = page.locator('.hero-video video')
  await expect(video).toHaveJSProperty('videoWidth', 1920)
  const source = () => video.evaluate(v => (v as HTMLVideoElement).currentSrc)
  if ((await source()).endsWith('.av1.mp4')) await video.dispatchEvent('error')
  await expect.poll(source).toMatch(/\.h264\.mp4$/)
  await expect(video).toHaveJSProperty('paused', false)
  await expect(video).toHaveJSProperty('videoWidth', 1920)
})

test('public build excludes the sample seed and opens an empty, persistent board', async ({ page }) => {
  const html = await readFile('site/index.html', 'utf8')
  for (const project of initialPlan.projects) expect(html.includes(project.name)).toBe(false)
  for (const task of initialPlan.tasks) expect(html.includes(task.title)).toBe(false)
  await page.goto(site)
  await expect(page.locator('h1')).toContainText('One board across')
  await expect(page.getByRole('link', { name: 'Start free trial' }).first()).toHaveAttribute('href', 'https://board.duskboard.app/#signup')
  await page.goto(site + '#app')
  await expect(page.getByText('No tasks here')).toBeVisible()
  await page.getByRole('button', { name: 'Add task', exact: true }).click()
  await page.getByLabel('Task name').fill('Create my first project')
  await page.getByRole('button', { name: 'Create task' }).click()
  await page.reload()
  await expect(page.getByText('Create my first project')).toBeVisible()
})

test('the live demo can be edited and reset without touching the existing workspace', async ({ page }) => {
  await page.goto(seeded)
  await page.evaluate(({ key, plan }) => localStorage.setItem(key, JSON.stringify(plan)), {
    key: storageKey, plan: { ...initialPlan, user: 'Saved User' },
  })
  await page.reload()
  await page.getByRole('link', { name: 'Try live demo' }).click()
  await expect(page).toHaveURL(seeded + '#demo')
  const demo = page.getByRole('region', { name: 'Interactive demo' })
  await demo.getByText('Review design brief', { exact: true }).click()
  await page.getByLabel('Task name').fill('Demo only')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await demo.getByRole('button', { name: 'List', exact: true }).click()
  await expect(demo.getByText('Demo only')).toBeVisible()
  await demo.getByRole('button', { name: 'Reset demo' }).click()
  await expect(demo.getByText('Review design brief')).toBeVisible()
  await expect(demo.getByText('Demo only')).toHaveCount(0)
  await page.goto(seeded + '#app')
  await expect(page.getByText('Saved User')).toBeVisible()
  await expect(page.getByText(initialPlan.tasks[0].title, { exact: true })).toBeVisible()
  await expect(page.locator('.landing')).toHaveCount(0)
  await page.goBack()
  await expect(demo).toBeVisible()
  await expect(page.getByText('Saved User')).toHaveCount(0)
})

test('phone navigation, feature switcher, pricing, FAQ and motion preference', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(site)
  await expect(page.locator('.intro .flock')).toHaveCSS('animation-name', 'none')
  await expect(page.locator('.hero-video video')).toHaveAttribute('preload', 'none')
  await expect(page.getByRole('button', { name: 'Play the video' })).toBeVisible()
  const menu = page.getByRole('button', { name: 'Navigation' })
  await menu.click()
  await page.getByRole('navigation', { name: 'Page sections' }).getByText('How it works').click()
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByText('How it stays in step.')).toBeInViewport()
  await page.getByRole('button', { name: 'Live on every device' }).click()
  await expect(page.getByText(/within a second/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Start free trial, Team' })).toHaveAttribute('href', 'https://board.duskboard.app/#signup')
  await page.getByText('Can I use it on my phone?').click()
  await expect(page.getByText(/add it to your home screen/)).toBeVisible()
  await page.getByRole('link', { name: 'Back to top' }).click()
  await expect(page.locator('h1')).toBeInViewport()
  await expect(page.locator('.intro canvas').first()).not.toHaveAttribute('width', '300')
  await expect(page.getByRole('link', { name: 'Sign in' }).first()).toHaveAttribute('href', 'https://board.duskboard.app')
})
