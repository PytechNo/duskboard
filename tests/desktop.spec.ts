import { test, expect, _electron } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parse } from 'smol-toml'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { dayKey, newTask } from '../src/model'
import { syncTodo } from '../src/todo'
import { serve } from './serve'

// The desktop app is a window on the server. With a password it signs in first; after that it opens signed in.
// Each app and MCP session uses the test's settings and repositories.
async function launch(dir: string, server: string, password?: string, env: Record<string, string> = {}) {
  const app = await _electron.launch({ args: ['.', '--user-data-dir=' + join(dir, 'app')], env: { ...process.env,
    HOME: dir, DUSKBOARD_SERVER: server, CODEX_HOME: join(dir, 'codex'), CLAUDE_CONFIG_DIR: join(dir, 'claude-code'),
    APPDATA: join(dir, 'appdata'), DUSKBOARD_REPOS: join(dir, 'repos'), ...env } })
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
  test.setTimeout(45_000)
  const { dir, server, password } = await setup()
  // Claude Code has run here and has a server of its own; Claude Desktop is installed but has no settings file yet.
  const code = join(dir, 'claude-code', '.claude.json')
  const desktop = join(dir, process.platform === 'darwin' ? 'Library/Application Support' : 'appdata', 'Claude', 'claude_desktop_config.json')
  const settings = join(dirname(code), 'settings.json')
  const codex = join(dir, 'codex', 'config.toml')
  const original = '# My settings\n[mcp_servers.other]\ncommand = "other"\n'
  await mkdir(dirname(codex))
  await writeFile(codex, original)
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
  await page.getByRole('button', { name: 'Manage AI assistants' }).click()
  const panel = page.getByRole('dialog', { name: 'AI assistants' })
  await expect(panel.getByText(server.url + '/mcp')).toBeVisible()
  await panel.getByRole('button', { name: 'Connect Codex' }).click()
  await expect(panel.getByRole('button', { name: 'Remove Codex' })).toBeVisible()
  const saved = join(dir, 'app', 'connection.json')
  const initial = JSON.parse(await readFile(saved, 'utf8'))
  expect(initial).toEqual({ server: server.url, token: expect.any(String) })
  const toml = await readFile(codex, 'utf8')
  expect(toml.startsWith(original)).toBe(true)
  expect(toml).not.toContain(initial.token)
  expect(parse(toml).mcp_servers).toMatchObject({ duskboard: { command: 'node', args: [join(process.cwd(), 'electron', 'mcp.js')] } })
  const rules = { deniedMcpServers: [{ serverUrl: server.url + '/mcp' }], permissions: { deny: ['mcp__*__duskboard_web_*'] } }
  await panel.getByRole('button', { name: 'Connect Claude Code' }).click()
  await expect(panel.getByText(/duplicate web tools hidden/)).toBeVisible()
  expect(JSON.parse(await readFile(settings, 'utf8'))).toEqual(rules)
  await expect(readFile(desktop, 'utf8')).rejects.toThrow()
  await panel.getByRole('button', { name: 'Connect Claude Desktop' }).click()
  await expect(panel.getByRole('button', { name: 'Remove Claude Desktop' })).toBeVisible()

  // Each Claude app now starts mcp.js, and keeps the rest of its settings.
  const mcp = join(process.cwd(), 'electron', 'mcp.js')
  const entry = { type: 'stdio', command: 'node', args: [mcp], env: {} }
  expect(JSON.parse(await readFile(code, 'utf8'))).toEqual({ numStartups: 3, mcpServers: { other: { command: 'other' }, duskboard: entry } })
  expect(JSON.parse(await readFile(desktop, 'utf8'))).toEqual({ mcpServers: { duskboard: { command: 'node', args: [mcp] } } })

  // One local token is shared. Opening Settings checks it without issuing another.
  expect(JSON.parse(await readFile(saved, 'utf8')).token).toBe(initial.token)
  await panel.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Manage AI assistants' }).click()
  await expect(panel.getByText('Local setup saved', { exact: true })).toHaveCount(2)
  await panel.getByRole('button', { name: 'Remove Claude Code' }).click()
  await expect(panel.getByRole('button', { name: 'Connect Claude Code' })).toBeVisible()
  expect(JSON.parse(await readFile(settings, 'utf8'))).toEqual({})
  expect(JSON.parse(await readFile(saved, 'utf8'))).toEqual(initial)
  expect(JSON.parse(await readFile(desktop, 'utf8')).mcpServers.duskboard.command).toBe('node')
  expect(await readFile(codex, 'utf8')).toBe(toml)
  await panel.getByRole('button', { name: 'Connect Claude Code' }).click()
  await expect(panel.getByText(/duplicate web tools hidden/)).toBeVisible()
  expect(JSON.parse(await readFile(settings, 'utf8'))).toEqual(rules)
  await panel.getByText('Switch both Claude apps to web only').click()
  await panel.getByRole('button', { name: 'Use only the web connector for Claude' }).click()
  await expect(panel.getByRole('button', { name: 'Connect Claude Code' })).toBeVisible()
  expect(JSON.parse(await readFile(settings, 'utf8'))).toEqual({})
  expect(JSON.parse(await readFile(code, 'utf8')).mcpServers).toEqual({ other: { command: 'other' } })
  expect(JSON.parse(await readFile(desktop, 'utf8')).mcpServers).toEqual({})
  expect(await readFile(codex, 'utf8')).toBe(toml)
  await panel.getByRole('button', { name: 'Remove Codex' }).click()
  await expect(panel.getByRole('button', { name: 'Connect Codex' })).toBeVisible()
  expect(await readFile(codex, 'utf8')).toBe(original)

  // A malformed config only disables that app. The other launch commands still work.
  await writeFile(desktop, '{ broken')
  await panel.getByRole('button', { name: 'Connect Claude Code' }).click()
  await expect(panel.getByText(/duplicate web tools hidden/)).toBeVisible()
  await expect(panel.getByText(/Check the app’s settings file/)).toBeVisible()
  expect(await readFile(desktop, 'utf8')).toBe('{ broken')

  // The local server still selects the current repo, returns local paths and syncs before replying.
  const repos = join(dir, 'repos')
  const checkout = join(repos, 'isolated-session')
  await mkdir(join(checkout, '.git'), { recursive: true })
  const plan = join(checkout, 'PLAN.md')
  await writeFile(plan, '<!-- duskboard:start -->\n<!-- duskboard:end -->\n')
  const client = new Client({ name: 'test', version: '1' })
  try {
    await client.connect(new StdioClientTransport({ command: entry.command, args: entry.args, cwd: checkout,
      env: { ...process.env, DUSKBOARD_SERVER: '', DUSKBOARD_TOKEN: '', DUSKBOARD_CONNECTION: saved,
        DUSKBOARD_REPOS: repos } as Record<string, string> }))
    expect(client.getInstructions()).toContain('working in the isolated-session repository')
    expect(client.getInstructions()).toContain(repos)
    expect((await client.listTools()).tools.map(tool => tool.name).sort()).toEqual([
      'create_profile', 'create_project', 'create_task', 'delete_task', 'list_tasks', 'mark_synced', 'rename_repo',
      'repo_changes', 'update_project', 'update_task',
    ])
    expect((await client.callTool({ name: 'list_tasks', arguments: {} })).isError).toBeFalsy()
    const created = await client.callTool({ name: 'create_task', arguments: { title: 'Local task' } })
    expect(created.isError).toBeFalsy()
    const result = JSON.parse((created.content as { text: string }[])[0].text)
    expect(result.task.repos).toEqual(['isolated-session'])
    expect(result.repositories['isolated-session']).toEqual({ path: checkout, files: ['PLAN.md'] })
    expect(await readFile(plan, 'utf8')).toContain('## Local task')

    await panel.getByText('Other local apps and shared token').click()
    await panel.getByRole('button', { name: 'Remove shared token' }).click()
    await expect(panel.getByText('Local setup needs a token')).toBeVisible()
    expect(JSON.parse(await readFile(settings, 'utf8'))).toEqual({})
    await expect.poll(async () => (await client.listTools()).tools.length, { timeout: 7000 }).toBe(0)
    await panel.getByRole('button', { name: 'Restore local access' }).click()
    await expect(panel.getByText(/duplicate web tools hidden/)).toBeVisible()
    expect(JSON.parse(await readFile(settings, 'utf8'))).toEqual(rules)
    await expect.poll(async () => (await client.listTools()).tools.length, { timeout: 7000 }).toBe(10)
    expect((await client.callTool({ name: 'list_tasks', arguments: {} })).isError).toBeFalsy()
  } finally { await client.close() }
  // Simulate "claude mcp remove" while Duskboard is running.
  await writeFile(code, JSON.stringify({ numStartups: 3, mcpServers: { other: { command: 'other' } } }))
  await expect.poll(async () => JSON.parse(await readFile(settings, 'utf8')), { timeout: 7000 }).toEqual({})
  expect(JSON.parse(await readFile(saved, 'utf8'))).toEqual({ server: server.url, token: expect.any(String) })
  await app.close();

  ({ app, page } = await launch(dir, ''))
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible()
  await app.close()
})

test('background sync is opt-in, continues with the window hidden and stops on quit', async () => {
  test.setTimeout(45_000)
  const { dir, server, password } = await setup()
  const repo = join(dir, 'repos', 'work')
  await mkdir(join(repo, '.git'), { recursive: true })
  const plan = join(repo, 'PLAN.md')
  await writeFile(plan, '<!-- duskboard:start -->\n<!-- duskboard:end -->\n')
  const { app, page } = await launch(dir, server.url, password)
  try {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('button', { name: 'Manage AI assistants' }).click()
    const toggle = page.getByRole('checkbox', { name: 'Sync planning files when the window is closed' })
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
    // The address came from DUSKBOARD_SERVER. Enabling tray sync should only save the preference.
    expect(JSON.parse(await readFile(join(dir, 'app', 'connection.json'), 'utf8'))).toEqual({ background: true })
    const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await expect.poll(visible).toBe(false)
    const response = await fetch(server.url + '/agent', { method: 'POST',
      headers: { authorization: 'Bearer ' + server.cli('add-token', 'tester'), 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'create_task', args: { title: 'From another device', repos: ['work'] } }) })
    expect(response.ok).toBe(true)
    await expect.poll(() => readFile(plan, 'utf8'), { timeout: 20_000 }).toContain('From another device')
    await app.evaluate(({ app }) => { app.emit('activate') })
    await expect.poll(visible).toBe(true)
  } finally { await app.close() }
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

test("a planning block with another board's tasks waits until the person chooses this board for it", async () => {
  test.setTimeout(65_000)
  const { dir, server, password } = await setup()
  const repo = join(dir, 'repos', 'app')
  await mkdir(join(repo, '.git'), { recursive: true })
  const todo = join(repo, 'TODO.md')
  // As a version before boards had ids wrote it, with a task this new board doesn't have.
  const elsewhere = { ...newTask('inbox'), title: 'From another board', repos: ['app'] }
  const foreign = syncTodo('# Plan\n\n<!-- duskboard:start -->\n<!-- duskboard:end -->\n', [elsewhere], dayKey())!.text
  await writeFile(todo, foreign)
  const { app, page } = await launch(dir, server.url, password)
  try {
    const waiting = page.getByText(/TODO.md in app has tasks that aren't on this board/)
    await expect(waiting).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText(/Planning file sync needs attention/)).toHaveCount(0)
    expect(await readFile(todo, 'utf8')).toBe(foreign)
    await page.getByRole('button', { name: 'Sync it with this board' }).click()
    await expect(page.getByText('TODO.md now syncs with this board.')).toBeVisible()
    await expect(waiting).toHaveCount(0)
    await expect.poll(() => readFile(todo, 'utf8'), { timeout: 20_000 })
      .toMatch(/^# Plan\n\n<!-- duskboard:start v2 board=[0-9a-f]{12}: [^\n]+\n<!-- duskboard:end -->\n$/)
  } finally { await app.close() }
})

test('the app follows a board that moved for good to its new address, and saves it', async () => {
  const { dir, server, password } = await setup()
  // The board's old address now shows a website at / and sends everything else on, for good, to the board.
  const site = createServer((req, res) => req.url === '/'
    ? res.writeHead(200, { 'content-type': 'text/html' }).end('<!DOCTYPE html><title>Duskboard</title><p>The website</p>')
    : res.writeHead(308, { location: server.url + req.url }).end())
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', resolve))
  const old = `http://127.0.0.1:${(site.address() as AddressInfo).port}`
  const saved = join(dir, 'app', 'connection.json')
  await mkdir(dirname(saved), { recursive: true })
  await writeFile(saved, JSON.stringify({ server: old }))
  // No DUSKBOARD_SERVER: the app opens the address it saved.
  const { app, page } = await launch(dir, '', password)
  try {
    await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible()
    expect(new URL(page.url()).origin).toBe(server.url)
    expect(JSON.parse(await readFile(saved, 'utf8')).server).toBe(server.url)
  } finally {
    await app.close()
    site.closeAllConnections()
    site.close()
  }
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

test('choosing local planning files gives a repo its own, which Git ignores, and its edits reach the board', async () => {
  test.setTimeout(80_000)
  const { dir, server, password } = await setup()
  const repo = join(dir, 'repos', 'app')
  const other = join(dir, 'repos', 'other')
  await mkdir(join(repo, '.git'), { recursive: true })
  await mkdir(join(other, '.git'), { recursive: true })
  // The other repo's block shows when a sync has run.
  const tracked = join(other, 'TODO.md')
  await writeFile(tracked, '<!-- duskboard:start -->\n<!-- duskboard:end -->\n')
  const local = join(repo, '.duskboard', 'TODO.md')
  const token = server.cli('add-token', 'tester')
  await fetch(server.url + '/agent', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ tool: 'create_task', args: { title: 'Kept on this computer', repos: ['app', 'other'] } }) })
  const { app, page } = await launch(dir, server.url, password)
  try {
    await expect.poll(() => readFile(tracked, 'utf8'), { timeout: 25_000 }).toMatch(/## Kept on this computer/)
    // Let the sync that follows its own write run too. Then nothing on the board or in the files changes.
    await page.waitForTimeout(11_000)
    expect(await readFile(local, 'utf8').catch(() => 'none')).toBe('none')
    // The choice alone starts a sync.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByLabel('Repo planning files').selectOption('local')
    await expect(page.getByText(/in \.duskboard\/TODO\.md in your own clone/)).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => readFile(local, 'utf8').catch(() => ''), { timeout: 15_000 }).toMatch(/## Kept on this computer/)
    expect(await readFile(join(repo, '.git', 'info', 'exclude'), 'utf8')).toMatch(/^\/\.duskboard\/$/m)
    // The other repo's block in TODO.md keeps syncing there, and gets no local file.
    expect(await readFile(join(other, '.duskboard', 'TODO.md'), 'utf8').catch(() => 'none')).toBe('none')
    await writeFile(local, (await readFile(local, 'utf8')).replace('Status: To do', 'Status: Done'))
    await expect.poll(() => row(dir, 'Kept on this computer'), { timeout: 15_000 })
      .toEqual(expect.objectContaining({ status: 'Done' }))
    await expect.poll(() => readFile(tracked, 'utf8'), { timeout: 15_000 }).toMatch(/Status: Done/)
    await expect(page.getByText(/Planning file sync needs attention/)).toHaveCount(0)
  } finally { await app.close() }
})

test('the Repos page updates what is behind, clones what is missing and looks in the folders chosen', async () => {
  test.setTimeout(60_000)
  const { dir, server, password } = await setup()
  const [repos, more, remotes, other] = ['repos', 'more', 'remotes', 'other'].map(name => join(dir, name))
  for (const folder of [repos, more, remotes, other]) await mkdir(folder)
  // example.test stands for a folder of bare repositories, without this computer's own Git settings.
  const config = join(dir, 'gitconfig')
  await writeFile(config, '[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n' +
    `[url "${remotes.replaceAll('\\', '/')}/"]\n\tinsteadOf = https://example.test/me/\n`)
  const env = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1' }
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: { ...process.env, ...env }, stdio: 'pipe' })
  const push = async (name: string, file: string) => {
    await writeFile(join(other, name, file), file)
    git(join(other, name), 'add', '.')
    git(join(other, name), 'commit', '--quiet', '-m', file)
    git(join(other, name), 'push', '--quiet', 'origin', 'HEAD:main')
  }
  for (const [name, home] of [['app', repos], ['site', repos], ['away', undefined], ['extra', more]] as const) {
    git(remotes, 'init', '--quiet', '--bare', name)
    git(other, 'clone', '--quiet', 'https://example.test/me/' + name)
    await push(name, 'first.txt')
    if (home) git(home, 'clone', '--quiet', 'https://example.test/me/' + name)
  }
  await push('app', 'second.txt')
  await push('site', 'second.txt')
  await writeFile(join(repos, 'site', 'first.txt'), 'my edit')
  await fetch(server.url + '/agent', { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + server.cli('add-token', 'tester') },
    body: JSON.stringify({ tool: 'create_task', args: { title: 'Work elsewhere', repos: ['example.test/me/away'] } }) })
  const saved = join(dir, 'app', 'connection.json')
  await mkdir(dirname(saved))
  await writeFile(saved, JSON.stringify({ folders: [repos] }))

  const { app, page } = await launch(dir, server.url, password, { ...env, DUSKBOARD_REPOS: '' })
  try {
    await page.getByRole('button', { name: 'Repos', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Repos', exact: true })).toBeVisible()
    // Never asked yet: the page doesn't say they are up to date.
    await expect(page.getByRole('region', { name: 'Not checked' }).getByText('app', { exact: true })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Up to date' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Check now' }).click()
    const behind = page.getByRole('region', { name: 'Behind' })
    await expect(behind.getByText('1 commit behind', { exact: true })).toBeVisible()
    await expect(behind.getByText('1 commit behind · 1 uncommitted change')).toBeVisible()
    await expect(behind.getByRole('button', { name: 'Update app' })).toBeVisible()
    await expect(behind.getByRole('button', { name: 'Update site' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Update all (1)' }).click()
    await expect(page.getByText('Updated 1 repo')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Up to date' }).getByText('app', { exact: true })).toBeVisible()
    expect(await readFile(join(repos, 'app', 'second.txt'), 'utf8')).toBe('second.txt')
    expect(await readFile(join(repos, 'site', 'first.txt'), 'utf8')).toBe('my edit')

    const missing = page.getByRole('region', { name: 'Not on this computer' })
    await expect(missing.getByText('1 unfinished task')).toBeVisible()
    await missing.getByRole('button', { name: 'Clone away' }).click()
    await expect(page.getByRole('region', { name: 'Up to date' }).getByText('away', { exact: true })).toBeVisible()
    await expect(missing).toHaveCount(0)
    expect(await readFile(join(repos, 'away', 'first.txt'), 'utf8')).toBe('first.txt')

    // A repository can't be a folder of repositories. A real one is saved, and AI sessions look in it too.
    const choose = (folder: string) => app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as unknown as typeof dialog.showOpenDialog
    }, folder)
    await page.getByRole('button', { name: 'Folders' }).click()
    const folders = page.getByRole('dialog', { name: 'Repo folders' })
    await choose(join(repos, 'app'))
    await folders.getByRole('button', { name: 'Add a folder' }).click()
    await expect(page.getByText(/app is a repository itself/)).toBeVisible()
    await choose(more)
    await folders.getByRole('button', { name: 'Add a folder' }).click()
    await expect(folders.getByRole('button', { name: 'Stop looking in ' + more })).toBeVisible()
    await folders.getByRole('checkbox', { name: 'Check for new commits every hour' }).click()
    await expect(folders.getByRole('checkbox')).not.toBeChecked()
    expect(JSON.parse(await readFile(saved, 'utf8'))).toEqual({ folders: [repos, more], checkRepos: false })
    await folders.getByRole('button', { name: 'Done' }).click()
    await expect(page.getByRole('region', { name: 'Not checked' }).getByText('extra', { exact: true })).toBeVisible()
    const client = new Client({ name: 'test', version: '1' })
    try {
      await client.connect(new StdioClientTransport({ command: 'node', args: [join(process.cwd(), 'electron', 'mcp.js')], cwd: dir,
        env: { ...process.env, DUSKBOARD_SERVER: '', DUSKBOARD_TOKEN: '', DUSKBOARD_CONNECTION: saved, DUSKBOARD_REPOS: '' } as Record<string, string> }))
      expect(client.getInstructions()).toContain(`${repos}, ${more}`)
    } finally { await client.close() }
  } finally { await app.close() }
})
