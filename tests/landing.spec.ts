import { test, expect } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'
import { initialPlan } from '../src/seed'
import { storageKey } from '../src/model'

const site = pathToFileURL('site/index.html').href
const seeded = pathToFileURL('dist/index.html').href

test('public build excludes the sample seed and opens an empty, persistent board', async ({ page }) => {
  const html = await readFile('site/index.html', 'utf8')
  for (const project of initialPlan.projects) expect(html.includes(project.name)).toBe(false)
  for (const task of initialPlan.tasks) expect(html.includes(task.title)).toBe(false)
  await page.goto(site)
  await expect(page.locator('h1')).toContainText('All your projects.')
  await page.getByRole('link', { name: 'Get started free' }).first().click()
  await expect(page).toHaveURL(site + '#app')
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
  await page.getByRole('link', { name: 'Open app' }).first().click()
  await expect(page.getByText('Saved User')).toBeVisible()
  await expect(page.getByText(initialPlan.tasks[0].title, { exact: true })).toBeVisible()
  await expect(page.locator('.landing')).toHaveCount(0)
  await page.goBack()
  await expect(demo).toBeVisible()
  await expect(page.getByText('Saved User')).toHaveCount(0)
})

test('phone navigation, feature switcher, FAQ and motion preference', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(site)
  await expect(page.locator('.intro .flock')).toHaveCSS('animation-name', 'none')
  const menu = page.getByRole('button', { name: 'Navigation' })
  await menu.click()
  await page.getByRole('navigation', { name: 'Page sections' }).getByText('Features').click()
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByText('From to do to done.')).toBeInViewport()
  await page.getByRole('button', { name: 'Plan around deadlines' }).click()
  await expect(page.getByText(/Only missed deadlines/)).toBeVisible()
  await page.getByText('Where are my tasks saved?').click()
  await expect(page.getByText(/Your tasks stay/)).toBeVisible()
  await page.getByRole('link', { name: 'Back to top' }).click()
  await expect(page.locator('h1')).toBeInViewport()
  await expect(page.locator('.intro canvas').first()).not.toHaveAttribute('width', '300')
  await page.getByRole('link', { name: 'Open app' }).first().click()
  await expect(page.getByRole('button', { name: 'Open sidebar' })).toBeVisible()
})
