import { test, expect } from '@playwright/test'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from './serve'

test('sign up by email, create a team and switch back to Personal', async ({ page }) => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-web-'))
  const outbox = join(dir, 'outbox')
  const server = await serve(dir, { DUSKBOARD_WORKSPACES: join(dir, 'workspaces'), DUSKBOARD_ORIGIN: 'https://example.org',
    TEST_OUTBOX: outbox, NODE_OPTIONS: '--import=' + new URL('./mail.mjs', import.meta.url).href,
    RESEND_API_KEY: 'test', DUSKBOARD_FROM: 'test@example.org' })
  try {
    // The site's trial button opens the sign-up form directly.
    await page.goto(server.url + '/#signup')
    await page.getByLabel('Email').fill('new@example.org')
    await page.getByRole('button', { name: 'Email me a sign-up link' }).click()
    await expect(page.getByRole('status')).toContainText('Follow the link')
    await page.goto('about:blank')
    await page.goto(server.url + '/#link=' + await readFile(outbox, 'utf8'))
    await page.getByLabel('Name').fill('New')
    await page.getByLabel('New password').fill('a good password')
    await page.getByRole('button', { name: 'Create account' }).click()
    const settings = page.getByRole('button', { name: 'Settings', exact: true })
    await settings.click()
    await expect(page.getByText(/Free trial ends/)).toBeVisible()
    await page.getByLabel('Team name').fill('Test team')
    await page.getByRole('button', { name: 'Create team' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await settings.click()
    await expect(page.getByText(/1 of 10 members/)).toBeVisible()
    await page.getByLabel('Invite by email').fill('invited@example.org')
    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await expect(page.getByText('Invitation sent')).toBeVisible()
    // A team keeps repos' planning files out of Git; a personal board keeps them in the repo's TODO.md.
    await expect(page.getByLabel('Repo planning files')).toHaveValue('local')
    await page.getByLabel('Workspace').selectOption({ label: 'Personal' })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await settings.click()
    await expect(page.getByText(/Personal · Owner/)).toBeVisible()
    await expect(page.getByLabel('Repo planning files')).toHaveValue('tracked')
  } finally { server.stop() }
})

test('a migrated owner signs in by email on a phone without needing billing or email delivery', async ({ page }) => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-owner-'))
  const old = await serve(dir)
  const password = old.cli('add-user', 'Owner')
  old.stop()
  const server = await serve(dir, { DUSKBOARD_WORKSPACES: join(dir, 'workspaces'), DUSKBOARD_ORIGIN: 'https://example.org',
    DUSKBOARD_MIGRATE_OWNER: 'owner@example.org', RESEND_API_KEY: '' })
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(server.url)
    await expect(page.getByText('Start free trial')).toHaveCount(0)
    await page.getByLabel('Email').fill('owner@example.org')
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByLabel('Open sidebar').click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.getByText(/Complimentary access/)).toBeVisible()
    await expect(page.getByText(/Subscribe to/)).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  } finally { server.stop() }
})
