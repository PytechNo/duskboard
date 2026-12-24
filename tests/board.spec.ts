import { test, expect, type Locator } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'

const url = pathToFileURL('dist/index.html').href + '#app'
const first = 'Send Northwind EDI test run 1'
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 12, 11))
  await page.goto(url)
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible()
})

test('create a project and task, set deadline and checklist, reload, finish, delete and undo', async ({ page }) => {
  await page.getByRole('button', { name: 'New task', exact: true }).click()
  const modal = page.getByRole('dialog')
  await modal.getByLabel('Task name').fill('Send meeting notes')
  await modal.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByPlaceholder('Project name').fill('Project Alpha')
  await page.getByRole('button', { name: 'Create project' }).click()
  await modal.getByRole('button', { name: 'Priority', exact: true }).click()
  await page.getByRole('menuitem', { name: 'High' }).click()
  await modal.getByRole('button', { name: 'Set date' }).click()
  await page.getByRole('button', { name: 'Tomorrow' }).click()
  await modal.getByPlaceholder('Add a step').fill('Review draft')
  await modal.getByPlaceholder('Add a step').press('Enter')
  await modal.getByRole('checkbox').check()
  await modal.getByRole('button', { name: 'Create task' }).click()
  await page.reload()
  await page.getByRole('button', { name: /Upcoming/ }).click()
  const card = page.getByRole('article').filter({ hasText: 'Send meeting notes' })
  await expect(card).toContainText('Project Alpha')
  await expect(card).toContainText('1/1')
  await expect(card).toContainText('Tomorrow')
  await expect(card).toContainText('High')
  await card.getByRole('button', { name: /Actions/ }).click()
  await page.getByRole('menuitem', { name: 'Done' }).click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: /Completed/ }).click()
  await expect(card).toHaveClass(/done/)
  await card.getByRole('button', { name: /Actions/ }).click()
  await page.getByRole('menuitem', { name: 'Delete task' }).click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(card).toHaveCount(1)
})

test('a project moves with its tasks to a new profile, back with Undo, on desktop and phone widths', async ({ page }) => {
  const port = page.getByRole('article').filter({ hasText: 'Confirm the VoIP number port' })
  const editor = page.getByRole('dialog', { name: 'Edit project' })
  const profile = editor.getByRole('button', { name: 'Profile', exact: true })
  await page.getByRole('button', { name: 'Edit VoIP' }).click()
  await expect(profile).toHaveText('Work')
  // A profile made from the project editor starts with that project, saved together with it.
  await editor.getByRole('button', { name: 'New profile' }).click()
  const naming = page.getByRole('dialog', { name: 'New profile' })
  await expect(naming).toContainText('It starts with VoIP, once you save the project.')
  await naming.getByLabel('Profile name').fill('Personal')
  await naming.getByRole('button', { name: 'Create profile' }).click()
  await expect(profile).toHaveText('Personal')
  await expect(editor).toContainText('Its tasks move with it to Personal.')
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.locator('.toast')).toContainText('Moved to Personal')
  await expect(page.getByRole('button', { name: 'Edit VoIP' })).toHaveCount(0)
  await expect(port).toHaveCount(0)

  await page.getByRole('button', { name: 'Profile: Work' }).click()
  await page.getByRole('menuitem', { name: 'Personal' }).click()
  await expect(page.locator('.nav-project')).toHaveCount(1)
  await expect(port).toBeVisible()
  // Moving a profile's last project out leaves it an empty Inbox, since every profile needs a project.
  await page.getByRole('button', { name: 'Edit VoIP' }).click()
  await profile.click()
  await page.getByRole('menuitem', { name: 'Work' }).click()
  await expect(editor).toContainText('Personal keeps an empty Inbox project, since every profile needs one.')
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.locator('.toast')).toContainText('Moved to Work')
  await expect(page.getByRole('button', { name: 'Edit Inbox' })).toBeAttached()
  await expect(port).toHaveCount(0)
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Edit VoIP' })).toBeAttached()
  await expect(page.getByRole('button', { name: 'Edit Inbox' })).toHaveCount(0)
  await expect(port).toBeVisible()

  // A profile can't have two projects with the same name: a move into one asks for another name.
  await page.reload()
  await page.getByRole('button', { name: 'Profile: Personal' }).click()
  await page.getByRole('menuitem', { name: 'Work' }).click()
  await page.getByRole('button', { name: 'Edit Garagist' }).click()
  await profile.click()
  await page.getByRole('menuitem', { name: 'Personal' }).click()
  await editor.getByLabel('Project name').fill('voip')
  await expect(editor).toContainText('Personal already has a project named “voip”. Rename this one to move it there.')
  await expect(editor.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  await editor.getByRole('button', { name: 'Cancel' }).click()

  // On a phone, the project's own Edit button opens the same editor.
  await page.setViewportSize({ width: 375, height: 667 })
  await page.getByRole('button', { name: 'Open sidebar' }).click()
  await page.getByRole('button', { name: /^Funfair/ }).click()
  await page.getByRole('button', { name: 'Edit project' }).click()
  await profile.click()
  await page.getByRole('menuitem', { name: 'Personal' }).click()
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.locator('.toast')).toContainText('Moved to Personal')
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible()
})

test('drag between columns, edit the date inline and check the result in the list', async ({ page }) => {
  const source = page.getByRole('button', { name: first, exact: true })
  const target = page.getByText('Confirm the VoIP number port', { exact: true })
  // Include intermediate moves so the pointer travels past the activation threshold.
  const from = (await source.boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + 30, from.y + 10)
  await page.mouse.down()
  await page.mouse.move(to.x + 30, to.y + 10, { steps: 12 })
  await page.mouse.up()
  const column = page.getByRole('region', { name: 'In progress' })
  await expect(column.getByText(first)).toBeVisible()
  // dnd-kit swallows every click for 50 ms after a drop (meant for the browser's own click at the end of the drag),
  // which a test can beat but a person can't. Run the page's clock past it before clicking the card again.
  await page.clock.runFor(100)
  const card = column.getByRole('article').filter({ hasText: first })
  await card.getByRole('button', { name: /Planned/ }).click()
  await page.getByRole('button', { name: 'Deadline', exact: true }).click()
  await page.getByRole('button', { name: '2026-12-10' }).click()
  await page.getByRole('button', { name: /Overdue/ }).click()
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await expect(page.getByText(first)).toBeVisible()
  await expect(page.getByText('Dec 10')).toBeVisible()
  await page.getByText(first).click()
  await expect(page.getByLabel('Task name')).toHaveValue(first)
})

test('search, combined filters, sorting and grouping', async ({ page }) => {
  await page.keyboard.press('/')
  await page.keyboard.type('SFTP')
  await expect(page.getByRole('article')).toHaveCount(2)
  await page.getByRole('button', { name: 'Filter' }).click()
  await page.getByRole('checkbox', { name: 'High' }).click()
  await page.getByRole('button', { name: 'status', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Waiting' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('article')).toHaveCount(1)
  await page.getByRole('button', { name: 'Sort by' }).click()
  await page.getByRole('menuitem', { name: 'Priority' }).click()
  await page.getByRole('button', { name: 'Group by' }).click()
  await page.getByRole('menuitem', { name: 'Project' }).click()
  await expect(page.getByRole('region', { name: 'Harbor ERP' }).getByRole('article')).toHaveCount(1)
})

test('mobile navigation, calendar creation and saving edits to a long task', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.getByRole('button', { name: 'Open sidebar' }).click()
  await page.getByRole('button', { name: /Funfair 5/ }).click()
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await page.getByText('Confirm catalogue changes with management', { exact: true }).click()
  await page.getByRole('checkbox').last().check()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  await page.getByRole('button', { name: 'Show 2026-12-16' }).click()
  await page.getByRole('button', { name: 'Add task on 2026-12-16' }).click()
  await page.getByLabel('Task name').fill('Take photos')
  await page.getByRole('button', { name: 'Create task' }).click()
  await expect(page.getByRole('button', { name: 'Take photos' })).toBeVisible()
})

test('JSON export, invalid file handling and confirmed restore', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  const result = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export backup' }).click()
  const data = JSON.parse(await readFile(await (await result).path(), 'utf8'))
  data.tasks[0].title = 'Restored task'
  const upload = page.locator('input[type=file]')
  await upload.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await expect(page.getByRole('alert')).toBeVisible()
  await upload.setInputFiles({ name: 'board.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  await page.getByRole('button', { name: 'Import backup' }).click()
  await expect(page.getByText('Restored task', { exact: true })).toBeVisible()
})

test('manual order survives a reload and can be changed in either direction', async ({ page }) => {
  const cards = page.getByRole('region', { name: 'To do' }).getByRole('article')
  for (const [source, target] of [[0, 1], [1, 0]]) {
    const from = (await cards.nth(source).boundingBox())!
    const to = (await cards.nth(target).boundingBox())!
    await page.mouse.move(from.x + 36, from.y + 55)
    await page.mouse.down()
    await page.mouse.move(to.x + 36, to.y + 55, { steps: 14 })
    await page.mouse.up()
    await expect(cards.nth(target)).toContainText(first)
    await page.reload()
    await expect(cards.nth(target)).toContainText(first)
  }
})

test('a busy day can be expanded and edited', async ({ page }) => {
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  await page.getByRole('button', { name: /more$/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: first }).click()
  await page.getByLabel('Task name').fill('Follow up')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Follow up' })).toBeVisible()
})

test('calendar tasks drag to another day and keep their kind of date, while done tasks stay', async ({ page }) => {
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  const day = (date: string) => page.locator('.day').filter({ has: page.getByRole('button', { name: 'Add task on ' + date, exact: true }) })
  const drag = async (source: Locator, date: string) => {
    await source.scrollIntoViewIfNeeded()
    const from = (await source.boundingBox())!
    const to = (await day(date).boundingBox())!
    await page.mouse.move(from.x + 20, from.y + 8)
    await page.mouse.down()
    await page.mouse.move(to.x + 40, to.y + 60, { steps: 12 })
    await page.mouse.up()
    // Past the 50 ms in which dnd-kit swallows clicks after a drop.
    await page.clock.runFor(100)
  }
  await drag(day('2026-12-12').getByRole('button', { name: first }), '2026-12-16')
  await expect(day('2026-12-16').getByRole('button', { name: first })).toHaveAttribute('title', /Planned/)
  await expect(day('2026-12-12').getByRole('button', { name: first })).toHaveCount(0)
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(day('2026-12-12').getByRole('button', { name: first })).toBeVisible()

  // The number port's deadline stays a deadline, and the new day is saved.
  const port = 'Confirm the VoIP number port'
  await drag(page.locator('.day').getByRole('button', { name: port }), '2026-12-22')
  await page.reload()
  await page.getByRole('button', { name: 'Calendar', exact: true }).click()
  await expect(day('2026-12-22').getByRole('button', { name: port })).toHaveAttribute('title', /Deadline/)

  // A click still opens the task, and a done task doesn't move.
  await day('2026-12-22').getByRole('button', { name: port }).click()
  await expect(page.getByLabel('Task name')).toHaveValue(port)
  await page.keyboard.press('Escape')
  const done = 'Rename FixIt to Garagist'
  await drag(day('2026-12-04').getByRole('button', { name: done }), '2026-12-09')
  await expect(day('2026-12-04').getByRole('button', { name: done })).toBeVisible()
  await expect(day('2026-12-09').getByRole('button', { name: done })).toHaveCount(0)

  // A task without a date gets one.
  await page.getByRole('button', { name: /^No date/ }).click()
  const undated = 'Test a variable product family'
  await drag(page.locator('.cal-unscheduled').getByRole('button', { name: undated }), '2026-12-29')
  await expect(day('2026-12-29').getByRole('button', { name: undated })).toBeVisible()
  await expect(page.locator('.cal-unscheduled').getByRole('button', { name: undated })).toHaveCount(0)
})

test('narrow board brings a matching column into view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 750 })
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.keyboard.type('management')
  await expect(page.getByText('Confirm catalogue changes with management', { exact: true })).toBeInViewport()
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(page.getByText(first, { exact: true })).toBeInViewport()
})

test('boards show two weeks of finished tasks, while Completed and search keep the rest', async ({ page }) => {
  const old = page.getByRole('article').filter({ hasText: 'Deploy production to CloudBox' })
  await expect(page.getByRole('article').filter({ hasText: 'Rename FixIt to Garagist' })).toBeVisible()
  await expect(old).toHaveCount(0)
  await page.getByRole('button', { name: /Completed/ }).click()
  await expect(old).toBeVisible()
  await page.getByRole('button', { name: /All tasks/ }).click()
  await page.locator('#search').fill('CloudBox')
  await expect(old).toBeVisible()
})

test('repos show on cards and are edited as a comma-separated list of ids or folder names', async ({ page }) => {
  const card = page.getByRole('article').filter({ hasText: first })
  await expect(card).toContainText('HARBOR-WEB')
  await card.getByRole('button', { name: first, exact: true }).click()
  const repos = page.getByRole('dialog').getByLabel('Repos')
  await expect(repos).toHaveValue('HARBOR-WEB')
  await repos.fill('HARBOR-WEB, bad:name')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  // A card shows an id's last part; search still finds the whole id.
  await repos.fill('HARBOR-WEB, github.com/example/harbor-app')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(card).toContainText('HARBOR-WEB, harbor-app')
  await page.locator('#search').fill('github.com/example')
  await expect(card).toBeVisible()
})

test("the desktop app shows no board on a page that isn't the server's, such as the site at an address the board left", async ({ page }) => {
  // The desktop app's preload script, on a page without the server mark.
  await page.addInitScript(() => { window.duskboard = { dragTask: () => {}, connectAI: async () => undefined } })
  await page.reload()
  await expect(page.getByText("This address shows Duskboard's website, not your board.")).toBeVisible()
  await expect(page.getByRole('heading', { name: 'All tasks' })).toHaveCount(0)
})
