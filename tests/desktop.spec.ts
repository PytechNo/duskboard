import { test, expect, _electron } from '@playwright/test'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { serve } from './serve'

// The desktop app is a window on the server. With a password it signs in first; after that it opens signed in.
// Each app and MCP session uses the test's settings and repositories.
async function launch(dir: string, server: string, password?: string) {
  const app = await _electron.launch({ args: ['.', '--user-data-dir=' + join(dir, 'app')], env: { ...process.env,
    DUSKBOARD_SERVER: server, CLAUDE_CONFIG_DIR: join(dir, 'claude-code'), APPDATA: join(dir, 'appdata'), DUSKBOARD_REPOS: join(dir, 'repos') } })
  const page = await app.firstWindow()
  if (password) {
    await page.getByLabel('Name').fill('tester')
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
  }
  if (server) await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible()
  return { app, page }
}
const row = (dir: string, title: string) => {
  const db = new DatabaseSync(join(dir, 'test.db'), { readOnly: true })
  try { return db.prepare('SELECT * FROM tasks WHERE title = ?').get(title) } finally { db.close() }
}
const servers: { stop: () => void }[] = []
test.afterEach(() => { for (const server of servers.splice(0)) server.stop() })
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-'))
  const server = await serve(dir)
  servers.push(server)
  return { dir, server, password: server.cli('add-user', 'tester') }
}

test('the desktop app signs in to the server once, and every change is saved there', async () => {
  const { dir, server, password } = await setup()
  let { app, page } = await launch(dir, server.url, password)
  await page.getByRole('button', { name: 'New task', exact: true }).click()
  await page.getByRole('dialog').getByLabel('Task name').fill('Saved on the server')
  await page.getByRole('button', { name: 'Create task' }).click()
  await expect.poll(() => row(dir, 'Saved on the server')).toEqual(expect.objectContaining({ status: 'To do' }))
  await app.close();
  ({ app, page } = await launch(dir, server.url))
  await expect(page.getByRole('article').filter({ hasText: 'Saved on the server' })).toBeVisible()
  await app.close()
})

test('the desktop app asks for the address once, and connects the AI assistants on this computer', async () => {
  const { dir, server, password } = await setup()
  // Claude Code has run here and has a server of its own; Claude Desktop is installed but has no settings file yet.
  const code = join(dir, 'claude-code', '.claude.json')
  const desktop = join(dir, 'appdata', 'Claude', 'claude_desktop_config.json')
  await mkdir(dirname(code), { recursive: true })
  await mkdir(dirname(desktop), { recursive: true })
  await writeFile(code, JSON.stringify({ numStartups: 3, mcpServers: { other: { command: 'other' } } }))
  let { app, page } = await launch(dir, '')
  await page.getByLabel("Duskboard's address").fill(server.url)
  await page.getByRole('button', { name: 'Open' }).click()
  await page.getByLabel('Name').fill('tester')
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Connect AI assistants' }).click()
  await expect(page.getByText('Connected: Claude Code and Claude Desktop can read and change the board.')).toBeVisible()

  // Each Claude app now starts mcp.js, and keeps the rest of its settings.
  const mcp = join(process.cwd(), 'electron', 'mcp.js')
  const entry = { type: 'stdio', command: 'node', args: [mcp], env: {} }
  expect(JSON.parse(await readFile(code, 'utf8'))).toEqual({ numStartups: 3, mcpServers: { other: { command: 'other' }, duskboard: entry } })
  expect(JSON.parse(await readFile(desktop, 'utf8'))).toEqual({ mcpServers: { duskboard: { command: 'node', args: [mcp] } } })

  // Settings that aren't valid JSON are left alone, and the message names only the apps connected.
  await writeFile(desktop, '{ broken')
  await page.getByRole('button', { name: 'Connect AI assistants' }).click()
  await expect(page.getByText('Connected: Claude Code can read and change the board.')).toBeVisible()
  expect(await readFile(desktop, 'utf8')).toBe('{ broken')

  // The command Claude Code was given reads the address and token from the app's folder, without any variable set.
  const saved = join(dir, 'app', 'connection.json')
  expect(JSON.parse(await readFile(saved, 'utf8'))).toEqual({ server: server.url, token: expect.any(String) })
  // MCP syncs its working directory on startup, even before the first tool call.
  const repos = join(dir, 'repos')
  const checkout = join(repos, 'isolated-session')
  await mkdir(join(checkout, '.git'), { recursive: true })
  const client = new Client({ name: 'test', version: '1' })
  try {
    await client.connect(new StdioClientTransport({ command: entry.command, args: entry.args, cwd: checkout,
      env: { ...process.env, DUSKBOARD_SERVER: '', DUSKBOARD_TOKEN: '', DUSKBOARD_CONNECTION: saved,
        DUSKBOARD_REPOS: repos } as Record<string, string> }))
    expect(client.getInstructions()).toContain('working in the isolated-session repository')
    expect(client.getInstructions()).toContain(repos)
    expect((await client.callTool({ name: 'list_tasks', arguments: {} })).isError).toBeFalsy()
  } finally { await client.close() }
  await app.close();

  ({ app, page } = await launch(dir, ''))
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible()
  await app.close()
})

test('the signed-in desktop syncs PLAN.md without connecting an assistant and recovers from an ambiguous opt-in', async () => {
  test.setTimeout(65_000)
  const { dir, server, password } = await setup()
  const repo = join(dir, 'repos', 'app')
  await mkdir(join(repo, '.git'), { recursive: true })
  const block = '<!-- duskboard:start -->\n<!-- duskboard:end -->\n'
  const plan = join(repo, 'PLAN.md')
  const todo = join(repo, 'TODO.md')
  await writeFile(plan, '# App plan\n\n' + block)
  await writeFile(todo, block)
  const { app, page } = await launch(dir, server.url, password)
  try {
    await page.getByRole('button', { name: 'New task', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Task name').fill('Synced by the app')
    await dialog.getByPlaceholder('Repository ids, e.g. github.com/you/app').fill('app')
    await dialog.getByRole('button', { name: 'Create task' }).click()
    await expect(page.getByText(/Planning file sync needs attention/)).toBeVisible({ timeout: 20_000 })
    expect(await readFile(plan, 'utf8')).toBe('# App plan\n\n' + block)
    await writeFile(todo, '# Personal notes\n')
    await expect.poll(() => readFile(plan, 'utf8'), { timeout: 20_000 }).toMatch(/## Synced by the app/)
    await expect(page.getByText(/Planning file sync needs attention/)).toHaveCount(0)
    expect(await readFile(todo, 'utf8')).toBe('# Personal notes\n')
    const text = await readFile(plan, 'utf8')
    await writeFile(plan, text.replace('Status: To do', 'Status: Done'))
    await expect.poll(() => row(dir, 'Synced by the app'), { timeout: 20_000 })
      .toEqual(expect.objectContaining({ status: 'Done' }))
  } finally { await app.close() }
})

test('a task drags out of the app as a Markdown file', async () => {
  const { dir, server, password } = await setup()
  const { app, page } = await launch(dir, server.url, password)
  const title = 'Drag me out ' + process.pid
  await page.getByRole('button', { name: 'New task', exact: true }).click()
  await page.getByRole('dialog').getByLabel('Task name').fill(title)
  await page.getByRole('button', { name: 'Create task' }).click()
  // Native drag can block Electron until a real mouse release. Capture the test app's
  // PID first because Playwright's app.process() on Windows points to its shell.
  const { temp, pid } = await app.evaluate(({ app }) => ({ temp: app.getPath('temp'), pid: process.pid }))
  try {
    page.getByRole('article').filter({ hasText: title }).locator('.drag-out').dispatchEvent('dragstart').catch(() => {})
    await expect.poll(() => readFile(join(temp, 'duskboard', title + '.md'), 'utf8').catch(() => ''))
      .toMatch(new RegExp('^# ' + title + '\\n\\n- Project: .+\\n- Status: To do\\n'))
  } finally {
    const closed = app.waitForEvent('close')
    process.kill(pid)
    await closed
  }
})

test('profiles are separate boards, and the app reopens on the last one', async () => {
  const { dir, server, password } = await setup()
  let { app, page } = await launch(dir, server.url, password)
  await page.getByRole('button', { name: 'Profile: Work' }).click()
  await page.getByRole('menuitem', { name: 'New profile' }).click()
  await page.getByRole('dialog').getByLabel('Profile name').fill('Personal')
  await page.getByRole('button', { name: 'Create profile' }).click()
  await expect(page.getByRole('article')).toHaveCount(0)
  await page.getByRole('button', { name: 'New task', exact: true }).click()
  await page.getByRole('dialog').getByLabel('Task name').fill('Personal errand')
  await page.getByRole('button', { name: 'Create task' }).click()
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect.poll(() => row(dir, 'Personal errand')).toBeTruthy()
  await app.close();
  ({ app, page } = await launch(dir, server.url))
  await expect(page.getByRole('article').filter({ hasText: 'Personal errand' })).toBeVisible()
  await page.getByRole('button', { name: 'Profile: Personal' }).click()
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click()
  await expect(page.getByRole('article').filter({ hasText: 'Personal errand' })).toHaveCount(0)
  await app.close()
})
