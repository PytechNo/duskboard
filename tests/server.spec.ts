import { test, expect, type Page, type Route } from '@playwright/test'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { serve } from './serve'

let dir: string
let server: Awaited<ReturnType<typeof serve>>
let password: string
test.beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'duskboard-'))
  server = await serve(dir)
  password = server.cli('add-user', 'tester')
})
test.afterEach(() => server.stop())

async function signIn(page: Page) {
  await page.goto(server.url)
  await page.getByLabel('Name').fill('tester')
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible()
}
const row = (title: string) => {
  const db = new DatabaseSync(join(dir, 'test.db'), { readOnly: true })
  try { return db.prepare('SELECT * FROM tasks WHERE title = ?').get(title) } finally { db.close() }
}

test('a server without accounts makes the first one on the sign-in page, with the code from its log', async ({ page }) => {
  const fresh = await serve(await mkdtemp(join(tmpdir(), 'duskboard-')))
  try {
    await page.goto(fresh.url)
    await page.getByLabel('Name').fill('first')
    await page.getByLabel('Password').fill('a long password')
    await page.getByLabel('Setup code').fill('guess')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByRole('alert')).toHaveText('Wrong setup code.')
    await page.getByLabel('Setup code').fill(fresh.setupCode!)
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible()
    // In a browser, Settings has no AI connection: that is the desktop app's.
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByRole('button', { name: 'Connect AI assistants' })).toHaveCount(0)
    // Repos keep the board's tasks in their TODO.md until someone chooses otherwise, for the whole board.
    const planning = page.getByLabel('Repo planning files')
    await expect(planning).toHaveValue('tracked')
    await planning.selectOption({ label: 'On each computer, ignored by Git' })
    await expect(page.getByText(/each repo's tasks in \.duskboard\/TODO\.md in your own clone/)).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(planning).toHaveValue('local')
  } finally { fresh.stop() }
})

test('signing in opens the board, and a change on one device shows on the others at once', async ({ page, browser }) => {
  await page.goto(server.url)
  await page.getByLabel('Name').fill('tester')
  await page.getByLabel('Password').fill('wrong')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('Wrong name or password.')
  await signIn(page)
  // Another device: a separate browser, signed in on its own.
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
  await signIn(phone)

  await page.getByRole('button', { name: 'New task', exact: true }).click()
  await page.getByRole('dialog').getByLabel('Task name').fill('Made on the PC')
  await page.getByRole('button', { name: 'Create task' }).click()
  const onPhone = phone.getByRole('article').filter({ hasText: 'Made on the PC' })
  await expect(onPhone).toBeVisible()

  // The PC has the task open while the phone moves it: saving the PC's edit keeps the phone's change.
  await page.getByRole('article').filter({ hasText: 'Made on the PC' }).getByRole('button', { name: /Actions/ }).click()
  await page.getByRole('menuitem', { name: 'Edit task' }).click()
  await onPhone.getByRole('button', { name: /Actions/ }).click()
  await phone.getByRole('menuitem', { name: 'In progress' }).click()
  await page.getByRole('dialog').getByLabel('Task name').fill('Renamed on the PC')
  await page.getByRole('button', { name: 'Save changes' }).click()
  for (const device of [page, phone])
    await expect(device.getByRole('region', { name: 'In progress' }).getByRole('article')).toContainText('Renamed on the PC')
  expect(row('Renamed on the PC')).toEqual(expect.objectContaining({ status: 'In progress' }))

  // Signing out brings back the sign-in form, on this device only.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await phone.reload()
  await expect(phone.getByRole('article').filter({ hasText: 'Renamed on the PC' })).toBeVisible()
})

test('a window open across a deploy loads the new page while nobody is looking, and comes back as it was', async ({ page }) => {
  // Until the route goes, this window gets an older build of the page than the one the server serves now.
  const older = async (route: Route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: (await response.text()).replace(/(name="duskboard-build" content=")\w+/, '$1older') })
  }
  await page.route(server.url + '/', older)
  await signIn(page)
  // Someone using the window gets a Reload to update button beside search: it doesn't reload under their hands.
  const ready = page.getByRole('status').filter({ hasText: 'A new version of Duskboard is ready.' })
  await expect(ready).toBeVisible()
  await page.getByRole('navigation', { name: 'Tasks and projects' }).getByRole('button', { name: /Today/ }).click()
  await page.getByRole('button', { name: 'List', exact: true }).click()
  const mark = () => page.evaluate(() => { Object.assign(window, { before: true }) })
  const reloaded = () => page.evaluate(() => !('before' in window))
  // Waiting for a reload: in the middle of one, the page can't answer yet.
  const settled = () => reloaded().catch(() => false)
  const hide = () => page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const sameView = async () => {
    await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'List', exact: true })).toHaveAttribute('aria-pressed', 'true')
  }

  // Hidden with a dialog open, it waits. Once the dialog closes, it reloads, on the same view.
  await page.getByRole('button', { name: 'New task', exact: true }).click()
  await mark()
  await hide()
  expect(await reloaded()).toBe(false)
  await page.keyboard.press('Escape')
  await expect.poll(settled).toBe(true)
  await sameView()

  // A proxy still serving the older page doesn't make it reload again for the same build.
  await expect(ready).toBeVisible()
  await mark()
  await hide()
  await page.waitForTimeout(1000)
  expect(await reloaded()).toBe(false)

  // Once the new page comes through, Reload brings it, with nothing more to offer.
  await page.unroute(server.url + '/', older)
  await ready.getByRole('button', { name: 'Reload to update', exact: true }).click()
  await expect.poll(settled).toBe(true)
  await sameView()
  await expect(ready).toHaveCount(0)
})

test('the desktop app offers a restart once it has downloaded a new version of itself', async ({ page }) => {
  await signIn(page)
  // The desktop app's preload script, as far as updates go: the test says when a download finishes.
  await page.addInitScript(() => {
    const state = window as unknown as { updateReady?: (update: { version: string }) => void; restarts: number }
    state.restarts = 0
    window.duskboard = { dragTask: () => {}, connectAI: async () => undefined,
      onUpdateReady: callback => { state.updateReady = callback; return () => {} },
      restartToUpdate: async () => { state.restarts++ } }
  })
  await page.reload()
  const restart = page.getByRole('button', { name: 'Restart to update', exact: true })
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible()
  await expect(restart).toHaveCount(0)
  await page.evaluate(() => (window as unknown as { updateReady: (update: { version: string }) => void }).updateReady({ version: '0.2.0' }))
  await expect(page.getByRole('status').filter({ hasText: 'Duskboard 0.2.0 is ready to install.' })).toBeVisible()
  await restart.click()
  expect(await page.evaluate(() => (window as unknown as { restarts: number }).restarts)).toBe(1)
})

test('saving an open checklist preserves a tick synced from PLAN.md while editing', async ({ page }) => {
  await signIn(page)
  const file = join(dir, 'PLAN.md')
  await writeFile(file, '<!-- duskboard:start -->\n<!-- duskboard:end -->\n')
  const worker = '../electron/todo.js'
  const { syncTodos } = await import(worker)
  const connection = { address: server.url, token: server.cli('add-token', 'tester') }
  const sync = async () => {
    const result = await syncTodos(connection, [{ path: dir, names: ['app'] }])
    expect(result.failures).toEqual([])
  }
  await page.getByRole('button', { name: 'New task', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Task name').fill('Release')
  await dialog.getByLabel('Repos').fill('app')
  const step = dialog.getByPlaceholder('Add a step')
  await step.fill('Test')
  await step.press('Enter')
  await step.fill('Ship')
  await dialog.getByRole('button', { name: 'Create task' }).click()
  await expect.poll(() => row('Release')).toBeTruthy()
  await sync()

  await page.getByTitle('Edit checklist').click()
  await dialog.getByRole('checkbox', { name: 'Ship' }).check()
  const text = await readFile(file, 'utf8')
  await writeFile(file, text.replace('- [ ] Test', '- [x] Test'))
  await sync()
  await expect(page.locator('.toast')).toContainText('Task updated from PLAN.md')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect.poll(() => row('Release')?.items).toBe(JSON.stringify([
    { text: 'Test', checked: true }, { text: 'Ship', checked: true },
  ]))
  await sync()
  expect(await readFile(file, 'utf8')).toContain('- [x] Test\n- [x] Ship')
})

test('AI assistants change tasks through the server, live on the board and with Undo', async ({ page }) => {
  const repos = join(dir, 'repos')
  await mkdir(join(repos, 'FakeRepo', 'src'), { recursive: true })
  await mkdir(join(repos, 'FakeRepo', '.git'))
  await writeFile(join(repos, 'FakeRepo', '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/example/FakeRepo.git\n')
  await writeFile(join(repos, 'FakeRepo', 'TODO.md'), '# To do')
  // Repos are named by their remote, so the folder's name doesn't matter.
  const fake = 'github.com/example/fakerepo'
  const connect = async (env: Record<string, string>) => {
    const client = new Client({ name: 'test', version: '1' })
    // Started inside a repo, the way Claude Code starts it in a session's folder.
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(process.cwd(), 'electron/mcp.js')],
      cwd: join(repos, 'FakeRepo', 'src'),
      env: { ...process.env, DUSKBOARD_REPOS: repos, DUSKBOARD_CONNECTION: join(dir, 'none.json'), ...env } as Record<string, string> }))
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] }
      return { error: result.isError, text: result.content[0].text }
    }
    return { client, call }
  }
  const unset = await connect({ DUSKBOARD_SERVER: '', DUSKBOARD_TOKEN: '' })
  expect((await unset.call('list_tasks')).text).toMatch(/isn't connected/)
  await unset.client.close()
  const refused = await connect({ DUSKBOARD_SERVER: server.url, DUSKBOARD_TOKEN: 'wrong' })
  expect((await refused.call('list_tasks')).text).toMatch(/refused this computer's token/)
  await refused.client.close()

  const { client, call } = await connect({ DUSKBOARD_SERVER: server.url, DUSKBOARD_TOKEN: server.cli('add-token', 'tester') })
  expect(client.getInstructions()).toContain(`working in the ${fake} repository`)
  await signIn(page)
  // Sent together, like parallel tool calls: neither may overwrite the other.
  const [first, second] = await Promise.all([call('create_task', { title: 'Drafted by AI', priority: 'High', date: '2026-12-20' }),
    call('create_task', { title: 'Second AI task', repos: ['Missing'] })])
  const { task, repositories } = JSON.parse(first.text)
  expect(task.repos).toEqual([fake])
  expect(repositories).toEqual({ [fake]: { path: join(repos, 'FakeRepo'), files: ['TODO.md'] } })
  expect(JSON.parse(second.text).repositories).toEqual({ Missing: { missing: true } })
  await expect(page.getByRole('article').filter({ hasText: 'Drafted by AI' })).toContainText('fakerepo')
  // A task still listing a folder name from before ids: results give its id, and rename_repo moves it there.
  const byFolder = JSON.parse((await call('create_task', { title: 'Listed by folder', repos: ['FakeRepo'] })).text)
  expect(byFolder.repositories).toEqual({ FakeRepo: { path: join(repos, 'FakeRepo'), files: ['TODO.md'], id: fake } })
  expect(JSON.parse((await call('rename_repo', { from: 'FakeRepo', to: fake })).text)).toEqual(expect.objectContaining({ renamed: 2 }))
  expect(row('Listed by folder')).toEqual(expect.objectContaining({ repos: JSON.stringify([fake]) }))
  await expect(page.getByRole('article').filter({ hasText: 'Second AI task' })).toBeVisible()
  await expect(page.locator('.toast')).toContainText('by AI')
  expect(row('Drafted by AI')).toEqual(expect.objectContaining({ priority: 'High', date: '2026-12-20', repos: JSON.stringify([fake]) }))

  expect((await call('update_task', { id: task.id, notes: 'Added by the agent' })).error).toBeFalsy()
  expect((await call('update_task', { id: task.id, status: 'Done' })).text).toContain('"completed"')
  expect(row('Drafted by AI')).toEqual(expect.objectContaining({ status: 'Done', notes: 'Added by the agent' }))
  await expect(page.locator('.toast')).toContainText('Task closed by AI')
  expect((await call('list_tasks')).text).not.toContain('Drafted by AI')
  expect((await call('update_task', { id: task.id, date: 'tomorrow' })).error).toBe(true)
  expect((await call('update_task', { id: task.id, repos: ['..'] })).text).toMatch(/repos must be ids/)
  expect((await call('create_task', { title: 'x', project: 'Nope' })).text).toMatch(/No project "Nope"/)

  // Every board change waits in a per-repo log until a session brings the repo's planning files in line.
  type Change = { id: number; repo: string; title: string; summary: string }
  const pending = async (repo?: string) => JSON.parse((await call('repo_changes', repo ? { repo } : {})).text) as
    { changes: Change[]; repositories: Record<string, unknown> }
  const logged = await pending(fake)
  // The fresh database's first save isn't logged, and either AI task may have made it.
  expect(logged.changes.filter(c => !c.summary.startsWith('Created')).map(c => [c.repo, c.title, c.summary])).toEqual([
    [fake, 'Drafted by AI', 'Notes now: "Added by the agent"'], [fake, 'Drafted by AI', 'Status: To do → Done']])
  expect(logged.repositories).toEqual({ [fake]: { path: join(repos, 'FakeRepo'), files: ['TODO.md'] } })
  // The board says which repos in view are behind, until they're synced. FakeRepo's TODO.md has no block to sync.
  await expect(page.locator('.drift')).toContainText(`fakerepo (${logged.changes.length})`)
  expect(JSON.parse((await call('mark_synced', { ids: logged.changes.map(c => c.id) })).text).synced).toBe(logged.changes.length)
  expect((await pending(fake)).changes).toEqual([])
  await expect(page.locator('.drift')).not.toContainText('fakerepo')

  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => row('Drafted by AI')).toEqual(expect.objectContaining({ status: 'To do', notes: 'Added by the agent' }))
  expect((await pending(fake)).changes.map(c => c.summary)).toEqual(['Status: Done → To do'])

  expect((await call('delete_task', { id: task.id })).error).toBeFalsy()
  await expect(page.getByRole('article').filter({ hasText: 'Drafted by AI' })).toHaveCount(0)
  expect(row('Drafted by AI')).toBeUndefined()
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => row('Drafted by AI')).toBeTruthy()

  // Projects made and renamed by AI show up on the open board at once, and Undo takes a rename back.
  const { project: garden } = JSON.parse((await call('create_project', { name: 'Garden' })).text)
  await expect(page.locator('.toast')).toContainText('Project created by AI')
  await expect(page.getByRole('button', { name: 'Edit Garden' })).toBeAttached()
  expect((await call('update_project', { project: garden.id, name: 'Backyard' })).error).toBeFalsy()
  await expect(page.locator('.toast')).toContainText('Project renamed by AI')
  await expect(page.getByRole('button', { name: 'Edit Backyard' })).toBeAttached()
  expect((await call('create_project', { name: 'backyard' })).text).toMatch(/already has a project named/)
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Edit Garden' })).toBeAttached()

  // A profile made by AI starts with an Inbox. A project moved into it takes its tasks and leaves this profile's board at
  // once, and Undo brings it back.
  const made = JSON.parse((await call('create_profile', { name: 'Personal' })).text)
  expect([made.profile.name, made.project.name]).toEqual(['Personal', 'Inbox'])
  await expect(page.locator('.toast')).toContainText('Profile created by AI')
  expect((await call('create_profile', { name: 'personal' })).text).toMatch(/already a profile named/)
  await call('create_task', { title: 'Water the plants', project: garden.id })
  await expect(page.getByRole('article').filter({ hasText: 'Water the plants' })).toBeVisible()
  expect(JSON.parse((await call('update_project', { project: garden.id, profile: 'Personal' })).text).project.profile).toBe('Personal')
  await expect(page.locator('.toast')).toContainText('Project moved by AI')
  await expect(page.getByRole('button', { name: 'Edit Garden' })).toHaveCount(0)
  await expect(page.getByRole('article').filter({ hasText: 'Water the plants' })).toHaveCount(0)
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Edit Garden' })).toBeAttached()
  await expect(page.getByRole('article').filter({ hasText: 'Water the plants' })).toBeVisible()
  await client.close()
})

test("the MCP server keeps its repo's TODO.md block in step with the board, both ways", async ({ page }) => {
  const repo = join(dir, 'repos', 'app')
  await mkdir(join(repo, '.git'), { recursive: true })
  await writeFile(join(repo, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:example/app.git\n')
  await writeFile(join(repo, 'TODO.md'), '# App\n\n<!-- duskboard:start -->\n<!-- duskboard:end -->\n\nMine.\n')
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(process.cwd(), 'electron/mcp.js')], cwd: repo,
    env: { ...process.env, DUSKBOARD_REPOS: join(dir, 'repos'), DUSKBOARD_SERVER: server.url, DUSKBOARD_TOKEN: server.cli('add-token', 'tester') } }))
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args }) as { content: { text: string }[] }).content.map(c => c.text)
  await signIn(page)
  await call('create_task', { title: 'First save, not logged' })
  const [, synced] = await call('create_task', { title: 'Ship the app', items: [{ text: 'Build' }, { text: 'Test' }] })
  expect(synced).toBe(`Duskboard updated ${join(repo, 'TODO.md')}.`)
  const text = await readFile(join(repo, 'TODO.md'), 'utf8')
  expect(text).toMatch(/^# App\n\n<!-- duskboard:start[^]+## Ship the app[^]+- \[ \] Test\n\n## First save[^]+<!-- duskboard:end -->\n\nMine\.\n$/)
  // With no PLAN.md, the block was all there was to update, so nothing is behind.
  await expect(page.getByRole('article').filter({ hasText: 'Ship the app' })).toBeVisible()
  await expect(page.locator('.drift')).toHaveCount(0)

  // A tick in the file reaches the open board on the next tool call, with Undo.
  await writeFile(join(repo, 'TODO.md'), text.replace('- [ ] Test', '- [x] Test'))
  expect((await call('list_tasks'))[1]).toContain('Applied a change from TODO.md to the board.')
  await expect(page.locator('.toast')).toContainText('Task updated from TODO.md')
  await expect.poll(() => row('Ship the app')).toEqual(expect.objectContaining({
    items: JSON.stringify([{ text: 'Build', checked: false }, { text: 'Test', checked: true }]) }))
  await client.close()
})
