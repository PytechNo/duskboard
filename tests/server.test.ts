import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { get } from 'node:http'
import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { blankPlan, dayKey, newTask, parsePlan, planDiff } from '../src/model'
import { serve } from './serve'

async function start(t: { after: (fn: () => void) => void }, dir?: string) {
  dir ??= await mkdtemp(join(tmpdir(), 'duskboard-server-'))
  const { url, cli, setupCode, stop } = await serve(dir)
  t.after(stop)
  const get = (path: string, headers = {}) => fetch(url + path, { headers })
  const post = (path: string, body: unknown, headers = {}) => fetch(url + path,
    { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const signIn = async () => {
    const login = await post('/api/login', { name: 'tester', password: cli('add-user', 'tester') })
    return { cookie: login.headers.get('set-cookie')!.split(';')[0] }
  }
  return { dir, url, cli, setupCode, get, post, signIn }
}
const json = async (response: Promise<Response>) => (await response).json()

test('the public site serves the landing page and redirects board requests', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-server-'))
  const { url, stop } = await serve(dir, { DUSKBOARD_SITE: 'https://site.example', DUSKBOARD_ORIGIN: 'https://board.example' })
  t.after(stop)
  const site = { 'x-forwarded-host': 'Site.example' }
  const landing = await fetch(url + '/', { headers: site })
  assert.equal(landing.status, 200)
  assert.ok(!(await landing.text()).includes('<meta name="duskboard-server">'))
  for (const [method, path] of [['GET', '/api/plan?view=1'], ['POST', '/agent'], ['GET', '/.well-known/oauth-authorization-server']]) {
    const moved = await fetch(url + path, { method, headers: site, redirect: 'manual' })
    assert.equal(moved.status, 308)
    assert.equal(moved.headers.get('location'), 'https://board.example' + path)
  }
  assert.ok((await (await fetch(url + '/')).text()).includes('<meta name="duskboard-server">'))
})

test('the site serves immutable media and supports seeking without accepting paths', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-media-'))
  const { url, stop } = await serve(dir, { DUSKBOARD_SITE: 'https://site.example', DUSKBOARD_ORIGIN: 'https://board.example' })
  t.after(stop)
  const headers = { 'x-forwarded-host': 'site.example' }
  const file = '/media/hero-phone-v1.h264.mp4'
  const full = await fetch(url + file, { headers })
  assert.equal(full.status, 200)
  assert.equal(full.headers.get('content-type'), 'video/mp4')
  assert.equal(full.headers.get('accept-ranges'), 'bytes')
  assert.equal(full.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  const bytes = Buffer.from(await full.arrayBuffer())
  assert.equal(Number(full.headers.get('content-length')), bytes.length)
  for (const [range, start, end] of [['0-99', 0, 99], ['-30', bytes.length - 30, bytes.length - 1],
    [bytes.length - 7 + '-', bytes.length - 7, bytes.length - 1]] as const) {
    const part = await fetch(url + file, { headers: { ...headers, range: 'bytes=' + range } })
    assert.equal(part.status, 206)
    assert.equal(part.headers.get('content-range'), `bytes ${start}-${end}/${bytes.length}`)
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(start, end + 1))
  }
  const invalid = await fetch(url + file, { headers: { ...headers, range: 'bytes=' + bytes.length + '-' } })
  assert.equal(invalid.status, 416)
  assert.equal(invalid.headers.get('content-range'), 'bytes */' + bytes.length)
  const head = await fetch(url + '/media/hero-phone-v1.webp', { headers, method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-type'), 'image/webp')
  assert.equal((await head.arrayBuffer()).byteLength, 0)
  // fetch would normalize the traversal before it reaches the server.
  for (const path of ['/media/../index.html', '/media/..%2Findex.html', '/media/missing.mp4', '/media/bad.exe']) {
    const status = await new Promise((resolve, reject) => get(url, { headers, path }, res => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject))
    assert.equal(status, 404)
  }
  assert.notEqual((await fetch(url + file)).status, 200)
})

test('the server keeps one board for signed-in people and AI tokens, and sends every change live', async t => {
  const { dir, url, cli, get, post } = await start(t)

  // Nothing but the health check without signing in.
  assert.equal((await get('/up')).status, 200)
  assert.equal((await get('/api/plan')).status, 401)
  assert.equal((await post('/api/changes', {})).status, 401)

  const password = cli('add-user', 'tester')
  assert.equal((await post('/api/login', { name: 'tester', password: 'wrong' })).status, 401)
  for (let i = 0; i < 5; i++) await post('/api/login', { name: 'nobody', password: 'guess' })
  assert.equal((await post('/api/login', { name: 'nobody', password: 'guess' })).status, 429)
  const login = await post('/api/login', { name: 'tester', password })
  assert.equal(login.status, 204)
  assert.match(login.headers.get('set-cookie')!, /HttpOnly; Secure; SameSite=Strict/)
  const cookie = { cookie: login.headers.get('set-cookie')!.split(';')[0] }

  // A new server starts from a blank board, with an id for planning blocks, and keeps them in each repo's TODO.md.
  // Open windows get it, then every change.
  const blank = await json(get('/api/plan', cookie))
  assert.match(blank.board, /^[0-9a-f]{12}$/)
  assert.deepEqual(blank, { plan: blankPlan, version: 0, drift: {}, board: blank.board, planningFiles: 'tracked' })
  // The desktop app learns from /up when to sync again. Without a sign-in, it says nothing about the board's choices.
  assert.deepEqual(await json(get('/up', cookie)), { version: 0, planningFiles: 'tracked' })
  assert.deepEqual(await json(get('/up')), { version: 0 })
  const reader = (await get('/api/events', cookie)).body!.pipeThrough(new TextDecoderStream()).getReader()
  t.after(() => reader.cancel())
  let buffer = ''
  const next = async () => {
    while (!buffer.includes('\n\n')) buffer += (await reader.read()).value
    const [event, ...rest] = buffer.split('\n\n')
    buffer = rest.join('\n\n')
    return JSON.parse(event.replace(/^data: /, ''))
  }
  // The first message also names the build of the page the server serves, as the page itself does, so a window open
  // across a deploy can tell its page is old.
  const first = await next()
  assert.equal(first.version, 0)
  assert.match(first.build, /^[0-9a-f]{16}$/)
  assert.ok((await (await get('/')).text()).includes(`<meta name="duskboard-build" content="${first.build}">`))

  const task = { ...newTask('inbox'), title: 'From the phone' }
  assert.deepEqual(await json(post('/api/changes', planDiff(blankPlan, { ...blankPlan, tasks: [task] }), cookie)),
    { plan: { ...blankPlan, tasks: [task] }, version: 1 })
  assert.deepEqual((await next()).plan.tasks, [task])

  // A change that would break the board, or isn't JSON, is refused.
  const untitled = planDiff(blankPlan, { ...blankPlan, tasks: [{ ...task, id: 'untitled', title: '' }] })
  assert.equal((await post('/api/changes', untitled, cookie)).status, 400)
  assert.equal((await fetch(url + '/api/changes', { method: 'POST', headers: cookie, body: '{}' })).status, 415)
  assert.equal((await json(get('/api/plan', cookie))).version, 1)

  // AI tools sign in with a token; their changes reach open windows with a message, and are logged per repo.
  const token = { authorization: 'Bearer ' + cli('add-token', 'tester') }
  assert.equal((await post('/agent', { tool: 'list_tasks' }, { authorization: 'Bearer wrong' })).status, 401)

  // Where repos keep the board's tasks is a person's choice for the board, never an AI's. list_tasks tells AIs.
  assert.equal((await post('/api/planning-files', { planningFiles: 'local' }, token)).status, 403)
  assert.equal((await post('/api/planning-files', { planningFiles: 'elsewhere' }, cookie)).status, 400)
  assert.deepEqual(await json(post('/api/planning-files', { planningFiles: 'local' }, cookie)), { planningFiles: 'local' })
  assert.deepEqual(await json(get('/api/planning-files', token)), { planningFiles: 'local' })
  assert.equal((await json(post('/agent', { tool: 'list_tasks' }, token))).value.planningFiles, 'local')
  assert.equal((await json(get('/up', token))).planningFiles, 'local')
  assert.equal((await json(get('/api/plan', cookie))).version, 1)
  const created = await json(post('/agent', { tool: 'create_task', args: { title: 'From Claude', repos: ['duskboard'] } }, token))
  assert.equal(created.value.task.title, 'From Claude')
  const live = await next()
  assert.equal(live.message, 'Task created by AI')
  // Each update says how many changes each repo's files don't show yet; marking them synced sends the count again.
  assert.deepEqual(live.drift, { duskboard: 1 })
  const { value: { changes } } = await json(post('/agent', { tool: 'repo_changes', args: { repo: 'duskboard' } }, token))
  assert.deepEqual(changes.map((c: { summary: string }) => c.summary), ['Created in Inbox: To do, Medium'])
  assert.deepEqual(await json(post('/agent', { tool: 'mark_synced', args: { ids: [changes[0].id] } }, token)), { value: { synced: 1 } })
  assert.deepEqual(await next(), { drift: {} })
  assert.deepEqual(await json(post('/agent', { tool: 'update_task', args: { id: 'nope' } }, token)),
    { error: 'No task with id "nope". Use list_tasks to find it.' })

  // A repo's new id moves its tasks and its waiting changes, and logs nothing new.
  await post('/agent', { tool: 'update_task', args: { id: created.value.task.id, notes: 'Waiting on review' } }, token)
  assert.equal((await next()).message, 'Task updated by AI')
  assert.deepEqual(await json(post('/agent', { tool: 'rename_repo', args: { from: 'duskboard', to: 'github.com/example/duskboard' } }, token)),
    { value: { from: 'duskboard', to: 'github.com/example/duskboard', renamed: 1 } })
  const renamed = await next()
  assert.equal(renamed.message, 'Repo renamed by AI')
  assert.deepEqual(renamed.plan.tasks[0].repos, ['github.com/example/duskboard'])
  const { value: { changes: moved } } = await json(post('/agent', { tool: 'repo_changes', args: {} }, token))
  assert.deepEqual(moved.map((c: { repo: string; summary: string }) => [c.repo, c.summary]),
    [['github.com/example/duskboard', 'Notes now: "Waiting on review"']])
  assert.deepEqual(await json(post('/agent', { tool: 'rename_repo', args: { from: 'duskboard', to: 'x' } }, token)),
    { error: 'No task lists the repo "duskboard".' })

  // Signing out ends the session; a new password ends every session and token.
  assert.equal((await post('/api/logout', {}, cookie)).status, 204)
  assert.equal((await get('/api/plan', cookie)).status, 401)
  cli('add-user', 'tester')
  assert.equal((await post('/agent', { tool: 'list_tasks' }, token)).status, 401)

  // The day's backup was made at start.
  assert.deepEqual(await readdir(join(dir, 'backups')), [`duskboard-${dayKey()}.db`])
})

test('the first account is made with the setup code from the log, and signed-in people make AI tokens', async t => {
  const { post, setupCode } = await start(t)
  assert.ok(setupCode)
  assert.deepEqual(await json(post('/api/token', {})), { error: 'Sign in first.', setup: true })
  const account = { name: 'tester', password: 'twelve chars' }
  assert.equal((await post('/api/setup', { ...account, code: 'guess' })).status, 403)
  assert.equal((await post('/api/setup', { ...account, password: 'short', code: setupCode })).status, 400)
  const setup = await post('/api/setup', { ...account, code: setupCode })
  assert.equal(setup.status, 204)
  const cookie = { cookie: setup.headers.get('set-cookie')!.split(';')[0] }
  // Only once, and the account signs in like any other.
  assert.equal((await post('/api/setup', { ...account, name: 'second', code: setupCode })).status, 409)
  assert.deepEqual(await json(post('/api/token', {})), { error: 'Sign in first.' })
  assert.equal((await post('/api/login', account)).status, 204)

  const { token } = await json(post('/api/token', {}, cookie))
  const bearer = { authorization: 'Bearer ' + token }
  assert.ok((await json(post('/agent', { tool: 'list_tasks' }, bearer))).value)
  // A token can't make more tokens.
  assert.equal((await post('/api/token', {}, bearer)).status, 403)
})

test('a database from the desktop app opens on the server, with repos from task notes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-server-'))
  const db = new DatabaseSync(join(dir, 'test.db'))
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE projects (id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL, color TEXT NOT NULL);
    CREATE TABLE tasks (id TEXT PRIMARY KEY, position INTEGER NOT NULL, project TEXT NOT NULL, title TEXT NOT NULL,
      status TEXT NOT NULL, priority TEXT NOT NULL, date TEXT NOT NULL, date_kind TEXT NOT NULL, completed TEXT NOT NULL,
      notes TEXT NOT NULL, items TEXT NOT NULL);
    INSERT INTO settings VALUES ('user', 'Test');
    INSERT INTO projects VALUES ('erp', 0, 'Harbor ERP', 'box', 'purple');
    INSERT INTO tasks VALUES ('edi', 0, 'erp', 'Send the EDI run', 'To do', 'High', '', 'Deadline', '', 'HARBOR-WEB #11 · Send it.', '[]')`)
  db.close()
  const { get, post, signIn } = await start(t, dir)
  const cookie = await signIn()
  const board = parsePlan(JSON.stringify((await json(get('/api/plan', cookie))).plan))
  assert.deepEqual(board.tasks[0].repos, ['HARBOR-WEB'])
  assert.equal(board.projects[0].profile, 'work')
  const moved = { ...board, tasks: [{ ...board.tasks[0], status: 'In progress' as const }] }
  assert.equal((await post('/api/changes', planDiff(board, moved), cookie)).status, 200)
  const saved = new DatabaseSync(join(dir, 'test.db'), { readOnly: true })
  assert.deepEqual({ ...saved.prepare('SELECT status, repos FROM tasks').get() }, { status: 'In progress', repos: '["HARBOR-WEB"]' })
  assert.deepEqual(saved.prepare('SELECT repo, summary FROM changes').all().map(r => ({ ...r })),
    [{ repo: 'HARBOR-WEB', summary: 'Status: To do → In progress' }])
  saved.close()
})
