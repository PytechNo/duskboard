import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { newTask, type Task } from '../src/model'
import { blockOwner, claimTodo, parseTodo, syncTodo } from '../src/todo'
import { serve } from './serve'

const today = '2026-12-15'
const task = (title: string, items: string[] = [], fields: Partial<Task> = {}): Task =>
  ({ ...newTask('inbox'), title, items: items.map(text => ({ text, checked: false })), ...fields })
const tick = (text: string, line: string) => text.replace(`- [ ] ${line}`, `- [x] ${line}`)
// Writes the block, then applies the file's edits to the board, as electron/todo.js does.
const emptyTodo = '# TODO\n\n<!-- duskboard:start -->\n<!-- duskboard:end -->\n'
const write = (text: string, tasks: Task[]) => syncTodo(text, tasks, today)!.text

test('an empty opted-in block is populated and a round trip changes nothing', () => {
  const tasks = [task('Ship it', ['Build', 'Test']), task('Later', [], { status: 'Waiting' })]
  const text = write(emptyTodo, tasks)
  assert.match(text, /^# TODO\n\n<!-- duskboard:start: [^\n]+ -->\n\n## Ship it <!-- duskboard:task [a-z0-9-]+ [0-9a-f]{6} 0 o[0-9a-f]{6} o[0-9a-f]{6} -->\nStatus: To do\n- \[ \] Build\n- \[ \] Test\n\n## Later <!-- [^\n]+ -->\nStatus: Waiting\n\n<!-- duskboard:end -->\n$/)
  assert.deepEqual(syncTodo(text, tasks, today), { edits: [], conflicts: [], text })
  // A TODO.md without the markers is the user's alone.
  assert.equal(syncTodo('# My list\n- [ ] Mine\n', tasks, today), undefined)
})

test('only the block changes: the rest of the file stays byte for byte, CRLF included', () => {
  const text = 'Intro\r\n\r\n<!-- duskboard:start -->\r\n<!-- duskboard:end -->\r\n\r\n## Mine\r\n- [ ] Not the board\'s\r\n'
  const out = write(text, [task('Ship it', ['Build'])])
  assert.ok(out.startsWith('Intro\r\n\r\n<!-- duskboard:start: '))
  assert.ok(out.endsWith('<!-- duskboard:end -->\r\n\r\n## Mine\r\n- [ ] Not the board\'s\r\n'))
  assert.doesNotMatch(out, /[^\r]\n/)
  assert.equal(parseTodo(out)!.tasks[0].items[0].text, 'Build')
})

test('edits on either side since the last sync are merged, ticks per item', () => {
  const board = task('Ship it', ['Build', 'Test', 'Deploy'])
  const text = write(emptyTodo, [board])
  // The file ticks Build, renames the task and starts it; the board ticks Test meanwhile.
  const edited = tick(text, 'Build').replace('## Ship it', '## Ship it today').replace('Status: To do', 'Status: in progress')
  const moved = { ...board, items: board.items.map(i => i.text === 'Test' ? { ...i, checked: true } : i) }
  const { edits, conflicts, text: out } = syncTodo(edited, [moved], today)!
  assert.deepEqual(conflicts, [])
  assert.deepEqual(edits, [{ id: board.id, title: 'Ship it today', status: 'In progress',
    items: [{ text: 'Build', checked: true }, { text: 'Test', checked: true }, { text: 'Deploy', checked: false }] }])
  assert.match(out, /## Ship it today <!--[^\n]+-->\nStatus: In progress\n- \[x\] Build\n- \[x\] Test\n- \[ \] Deploy\n/)
  // Once the board has the edits, the file and board agree.
  const applied = { ...moved, ...edits[0] } as Task
  assert.deepEqual(syncTodo(out, [applied], today)!.edits, [])

  // Items added, removed and reworded in the file keep their place; one added on the board joins too.
  const reworded = text.replace('- [ ] Test\n', '- [ ] Test on a phone\n- [ ] Write notes\n').replace('- [ ] Deploy\n', '')
  const added = { ...board, items: [...board.items, { text: 'Tell people', checked: false }] }
  assert.deepEqual(syncTodo(reworded, [added], today)!.edits[0].items!.map(i => i.text), ['Build', 'Test on a phone', 'Write notes', 'Tell people'])
})

test('each occurrence of a repeated checklist label syncs independently in existing blocks', () => {
  const board = task('Review twice', ['Review', 'Ship', 'Review'])
  const text = write(emptyTodo, [board])
  const first = tick(text, 'Review')
  const last = text.replace('- [ ] Ship\n- [ ] Review', '- [ ] Ship\n- [x] Review')
  for (const [file, checks] of [[first, [true, false, false]], [last, [false, false, true]]] as const) {
    const { edits, text: out } = syncTodo(file, [board], today)!
    const items = edits[0].items!
    assert.deepEqual(items.map(i => i.checked), checks)
    assert.deepEqual(syncTodo(out, [{ ...board, items }], today), { edits: [], conflicts: [], text: out })
  }
  const boardTick = { ...board, items: board.items.map((item, i) => ({ ...item, checked: i === 2 })) }
  const both = syncTodo(first, [boardTick], today)!
  assert.deepEqual(both.edits[0].items!.map(i => i.checked), [true, false, true])
  assert.equal(write(text, [boardTick]), write(last, [boardTick]))
})

test('a Git conflict pauses the worker before it can change either side or acknowledge drift', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-conflict-'))
  const file = join(dir, 'PLAN.md')
  const clean = write(emptyTodo, [task('Ship it', ['Test'])])
  const worker = '../electron/todo.js'
  const { syncTodos } = await import(worker)
  let requests = 0
  const connection = { address: 'http://localhost', fetch: () => { requests++; throw new Error('Unexpected request') } }
  for (const ancestor of ['', '||||||| base\n- [ ] Old\n']) {
    const conflict = clean.replace('- [ ] Test', '<<<<<<< HEAD\n- [x] Test\n' + ancestor + '=======\n- [ ] Verify\n>>>>>>> branch')
    await writeFile(file, conflict)
    const result = await syncTodos(connection, [{ path: dir, names: ['app'] }], today)
    assert.equal(requests, 0)
    assert.match(result.failures[0], /Git conflict/)
    assert.equal(await readFile(file, 'utf8'), conflict)
  }

  // A modify/delete conflict has an unmerged entry even with clean-looking Markdown.
  const git = (args: string[], input?: string) =>
    execFileSync('git', args, { cwd: dir, input, encoding: 'utf8' }).trim()
  git(['init', '--quiet'])
  await writeFile(file, clean)
  const object = git(['hash-object', '-w', 'PLAN.md'])
  git(['update-index', '--index-info'], `100644 ${object} 2\tPLAN.md\n`)
  const result = await syncTodos(connection, [{ path: dir, names: ['app'] }], today)
  assert.match(result.failures[0], /Git conflict in PLAN.md/)
  assert.equal(requests, 0)
  assert.equal(await readFile(file, 'utf8'), clean)
})

test('a merge or rebase stopped on another file pauses both directions until it ends, and worktrees never sync', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-operation-'))
  const { url, cli, stop } = await serve(dir)
  t.after(stop)
  cli('add-user', 'tester')
  const token = cli('add-token', 'tester')
  const board = async () => (await (await fetch(url + '/api/plan', { headers: { authorization: 'Bearer ' + token } })).json())
  const create = (args: object) => fetch(url + '/agent', { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ tool: 'create_task', args }) })
  await create({ title: 'First save, not logged' })
  await create({ title: 'Ship the app', repos: ['github.com/me/app'] })

  const repo = join(dir, 'app')
  await mkdir(repo)
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
    { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim()
  const stopped = (...args: string[]) => assert.throws(() => git(...args))
  git('init', '--quiet')
  const main = git('symbolic-ref', '--short', 'HEAD')
  await writeFile(join(repo, 'TODO.md'), emptyTodo)
  await writeFile(join(repo, 'notes.txt'), 'base\n')
  git('add', '.')
  git('commit', '--quiet', '-m', 'Base')
  git('checkout', '--quiet', '-b', 'side')
  await writeFile(join(repo, 'notes.txt'), 'side\n')
  git('commit', '--quiet', '-am', 'Side')
  git('checkout', '--quiet', main)
  await writeFile(join(repo, 'notes.txt'), 'main\n')
  git('commit', '--quiet', '-am', 'Main')

  const file = '../electron/todo.js'
  const { syncTodos } = await import(file)
  let requests = 0
  const counted: typeof fetch = (input, init) => { requests++; return fetch(input, init) }
  const sync = (path = repo) => syncTodos({ address: url, token, fetch: counted }, [{ path, names: ['github.com/me/app'] }], today)
  const todo = () => readFile(join(repo, 'TODO.md'), 'utf8')
  const pending = { 'github.com/me/app': 1 }
  assert.deepEqual((await board()).drift, pending)

  for (const [operation, start, abort] of [['merge', ['merge', 'side'], ['merge', '--abort']],
    ['rebase', ['rebase', main, 'side'], ['rebase', '--abort']]] as const) {
    stopped(...start)
    const before = await todo()
    const paused = await sync()
    assert.deepEqual(paused, { messages: [], failures: [`${repo}: Sync is paused until the ${operation} in progress finishes.`], claims: [] })
    assert.equal(requests, 0, 'neither reads the board, sends file edits nor acknowledges drift')
    assert.equal(await todo(), before)
    assert.deepEqual((await board()).drift, pending)
    git(...abort)
  }
  git('checkout', '--quiet', main)

  // A linked worktree of the same repository is skipped without a word, whatever its block says.
  const tree = join(dir, 'app-tree')
  git('worktree', 'add', '--quiet', tree, 'side')
  const treeTodo = await readFile(join(tree, 'TODO.md'), 'utf8')
  assert.deepEqual(await sync(tree), { messages: [], failures: [], claims: [] })
  assert.equal(requests, 0)
  assert.equal(await readFile(join(tree, 'TODO.md'), 'utf8'), treeTodo)

  // Once Git is done, the next sync resumes in the main checkout.
  assert.deepEqual(await sync(), { messages: [`Duskboard updated ${join(repo, 'TODO.md')}.`], failures: [], claims: [] })
  assert.match(await todo(), /## Ship the app/)
  assert.deepEqual((await board()).drift, {})
})

for (const edited of [true, false]) {
  const action = edited ? 'uploading a checkbox edit' : 'acknowledging drift for an unchanged file'
  test(`a rebase starting during the board fetch stops sync from ${action}`, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'duskboard-mid-sync-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    await mkdir(join(dir, '.git'))
    const file = join(dir, 'TODO.md')
    const tasks = [task('Ship it', ['Test'], { repos: ['app'] })]
    const clean = write(emptyTodo, tasks)
    const before = edited ? tick(clean, 'Test') : clean
    await writeFile(file, before)

    const requests: string[] = []
    const send: typeof fetch = async (input, init) => {
      const route = new URL(String(input)).pathname
      const request = route === '/agent' ? JSON.parse(String(init?.body)).tool : route
      requests.push(request)
      if (request === 'repo_changes') return Response.json({ value: { changes: [{ id: 1, repo: 'app' }] } })
      if (request === '/api/plan') {
        await mkdir(join(dir, '.git', 'rebase-merge'))
        return Response.json({ version: 1, plan: { tasks } })
      }
      throw new Error(`Unexpected request during rebase: ${request}`)
    }
    const worker = '../electron/todo.js'
    const { syncTodos } = await import(worker)
    const result = await syncTodos({ address: 'http://localhost', fetch: send }, [{ path: dir, names: ['app'] }], today)
    assert.deepEqual(requests, ['repo_changes', '/api/plan'])
    assert.deepEqual(result, { messages: [], failures: [`${dir}: Sync is paused until the rebase in progress finishes.`], claims: [] })
    assert.equal(await readFile(file, 'utf8'), before)
  })
}

test('when both sides changed the same thing, the board wins and the file keeps its version as a note', () => {
  const board = task('Ship it', ['Build', 'Test'])
  const text = write(emptyTodo, [board])
  const file = text.replace('## Ship it', '## Ship it now').replace('- [ ] Build\n', '').replace('Status: To do', 'Status: Done')
  const theirs = { ...board, title: 'Ship it soon', status: 'Waiting' as const, items: [{ text: 'Build', checked: true }, { text: 'Test', checked: false }] }
  const { edits, conflicts, text: out } = syncTodo(file, [theirs], today)!
  assert.deepEqual(edits, [])
  assert.deepEqual(conflicts, ['"Ship it soon": title "Ship it now"', '"Ship it soon": status Done', '"Ship it soon": removed "Build"'])
  assert.match(out, /## Ship it soon <!--[^\n]+-->\nStatus: Waiting\n- \[x\] Build\n- \[ \] Test\n> 2026-12-15: not applied, the board changed it too: title "Ship it now"\.\n/)
  // The note is the file's to keep until someone deletes it.
  assert.equal(syncTodo(out, [theirs], today)!.text, out)

  // An item the board removed that the file ticked, and a task the board deleted that the file changed.
  const two = [task('Keep', ['Old', 'New']), task('Drop', ['Gone'])]
  const ticked = tick(tick(write(emptyTodo, two), 'Old'), 'Gone')
  const after = syncTodo(ticked, [{ ...two[0], items: [{ text: 'New', checked: false }] }], today)!
  assert.deepEqual(after.conflicts, ['"Keep": ticked "Old"', `"Drop" is no longer on the board for this repo, so this file's changes to it weren't applied`])
  assert.doesNotMatch(after.text, /## Drop|- \[.\] Old/)
  // Deleted on the board and untouched in the file: it just goes.
  assert.deepEqual(syncTodo(write(emptyTodo, two), [two[0]], today)!.conflicts, [])
})

test('lines Duskboard does not read are kept, and finished tasks leave after 14 days', () => {
  const board = [task('Ship it', ['Build']), task('Shipped', [], { status: 'Done', completed: '2026-12-10' })]
  const text = write(emptyTodo, board).replace('- [ ] Build\n', '- [ ] Build\nSee the deploy notes.\n### My own heading\n- [ ] Mine\n')
  const out = write(text, board)
  assert.match(out, /- \[ \] Build\nSee the deploy notes\.\n### My own heading\n- \[ \] Mine\n\n## Shipped/)
  assert.deepEqual(syncTodo(text, board, today)!.edits, [])
  assert.doesNotMatch(write(out, [board[0], { ...board[1], completed: '2026-11-30' }]), /Shipped/)
})

test('sync opts in to one file per repo, retries stale writes and merges edits across repos', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-todo-'))
  const { url, cli, stop } = await serve(dir)
  t.after(stop)
  cli('add-user', 'tester')
  const token = cli('add-token', 'tester')
  const call = async (tool: string, args: object) => (await (await fetch(url + '/agent', { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ tool, args }) })).json()).value
  const board = async () => (await (await fetch(url + '/api/plan', { headers: { authorization: 'Bearer ' + token } })).json())
  const block = '<!-- duskboard:start -->\n<!-- duskboard:end -->\n'
  for (const name of ['app', 'site', 'docs']) await mkdir(join(dir, name))
  const app = join(dir, 'app', 'todo.md')
  const site = join(dir, 'site', 'TODO.md')
  const docs = join(dir, 'docs', 'Plan.md')
  await writeFile(app, block)
  execFileSync('git', ['init', '--quiet'], { cwd: join(dir, 'app') })
  execFileSync('git', ['add', 'todo.md'], { cwd: join(dir, 'app') })
  await writeFile(site, '# Site\n- [ ] By hand\n')
  await writeFile(docs, '# Plan\n\n' + block)
  await writeFile(join(dir, 'app', 'PLAN.md'), '# Keep my plan\n')
  await call('create_task', { title: 'First save, not logged' })
  const items = ['Build', 'Test', 'Ship'].map(text => ({ text, checked: false }))
  const { task: ship } = await call('create_task', { title: 'Ship the app', repos: ['github.com/me/app', 'docs'], items })
  await call('create_task', { title: 'Listed by folder', repos: ['app'] })
  await call('create_task', { title: 'Site task', repos: ['site'] })
  const repos = [{ path: join(dir, 'app'), names: ['github.com/me/app', 'app'] }, { path: join(dir, 'site'), names: ['site'] },
    { path: join(dir, 'docs'), names: ['docs'] }]
  const file = '../electron/todo.js'
  const { syncTodos } = await import(file)
  const sync = (send = fetch) => syncTodos({ address: url, token, fetch: send }, repos, today)

  assert.deepEqual(await sync(), { messages: [`Duskboard updated ${app}.`, `Duskboard updated ${docs}.`], failures: [], claims: [] })
  assert.match(await readFile(app, 'utf8'), /## Listed by folder[^]+## Ship the app/)
  assert.match(await readFile(docs, 'utf8'), /^# Plan\n\n<!-- duskboard:start[^]+## Ship the app/)
  assert.equal(await readFile(site, 'utf8'), '# Site\n- [ ] By hand\n')
  assert.equal(await readFile(join(dir, 'app', 'PLAN.md'), 'utf8'), '# Keep my plan\n')
  await assert.rejects(readFile(join(dir, 'docs', 'TODO.md')), { code: 'ENOENT' })
  assert.deepEqual((await board()).drift, { site: 1 })

  await writeFile(app, tick(await readFile(app, 'utf8'), 'Test'))
  await writeFile(docs, tick(await readFile(docs, 'utf8'), 'Ship'))
  let raced = false
  const result = await sync(async (input, init) => {
    if (!raced && String(input).endsWith('/api/planning-edits')) {
      raced = true
      await call('update_task', { id: ship.id, items: [{ ...items[0], checked: true }, ...items.slice(1)] })
      const response = await fetch(input, init)
      assert.equal(response.status, 409)
      return response
    }
    return fetch(input, init)
  })
  assert.equal(raced, true)
  assert.deepEqual(result.failures, [])
  assert.deepEqual((await board()).plan.tasks.find((t: Task) => t.id === ship.id).items,
    items.map(item => ({ ...item, checked: true })))
  await sync()
  assert.match(await readFile(app, 'utf8'), /- \[x\] Ship/)
  // Reading by path alone would miss a case-only rename on Windows.
  assert.ok((await readdir(join(dir, 'app'))).includes('todo.md'))
  assert.deepEqual(await readdir(join(dir, 'docs')), ['Plan.md'])
  assert.deepEqual((await board()).drift, { site: 1 })

  const duplicate = join(dir, 'docs', 'TODO.md')
  await writeFile(duplicate, block)
  const before = await readFile(docs, 'utf8')
  await call('update_task', { id: ship.id, title: 'Renamed on the board' })
  const ambiguous = await sync()
  assert.match(ambiguous.failures[0], /either TODO.md or PLAN.md/)
  assert.equal(await readFile(docs, 'utf8'), before)
  assert.equal(await readFile(duplicate, 'utf8'), block)
  assert.deepEqual((await board()).drift, { docs: 1, site: 1 })
  await writeFile(duplicate, '# Manual notes')
  assert.deepEqual((await sync()).failures, [])
  assert.match(await readFile(docs, 'utf8'), /Renamed on the board/)
  assert.deepEqual((await board()).drift, { site: 1 })
})

test('a block names its board in an opening line that versions up to 0.2.4 leave alone', () => {
  const tasks = [task('Ship it', ['Test'])]
  const unbound = write(emptyTodo, tasks)
  const bound = syncTodo(emptyTodo, tasks, today, 'b0a1')!.text
  assert.match(bound, /^<!-- duskboard:start v2 board=b0a1: Duskboard keeps this part/m)
  assert.equal(parseTodo(bound)!.board, 'b0a1')
  assert.equal(parseTodo(unbound)!.board, undefined)
  // 0.2.4's pattern for the opening line. It writes its own line back over any line it matches.
  const before = /^[ \t]*<!-- duskboard:start(?::[^\r\n]*)? -->[ \t]*$/m
  assert.equal(before.test(bound), false)
  assert.equal(before.test(unbound), true)
  // Without a board, a bound block keeps its own. A later version's line is left alone, and two blocks are refused.
  assert.equal(syncTodo(bound, tasks, today)!.text, bound)
  assert.equal(parseTodo(bound.replace(' v2 ', ' v3 ')), undefined)
  assert.throws(() => parseTodo(bound + '\n' + emptyTodo), /Keep one Duskboard block/)

  const ids = new Set(tasks.map(t => t.id))
  assert.equal(blockOwner(parseTodo(emptyTodo)!, 'b0a1', new Set()), 'this')
  assert.equal(blockOwner(parseTodo(unbound)!, 'b0a1', ids), 'this')
  assert.equal(blockOwner(parseTodo(unbound)!, 'b0a1', new Set()), 'unclear')
  assert.equal(blockOwner(parseTodo(bound)!, 'b0a1', new Set()), 'this')
  assert.equal(blockOwner(parseTodo(bound)!, 'c0ffee', ids), 'other')

  // Choosing a board changes the opening line and nothing else.
  const notes = '# Plan\n\nMy notes\n\n' + unbound + '\nAfter\n'
  const claimed = claimTodo(notes, 'c0ffee')
  assert.equal(claimed.replace(/^<!-- duskboard:start v2 board=c0ffee:.*$/m, 'X'), notes.replace(/^<!-- duskboard:start:.*$/m, 'X'))
  assert.equal(claimTodo(claimed, 'c0ffee'), claimed)
  assert.throws(() => claimTodo(claimed, 'b0a1'), /another board/)
})

test('a board keeps its id across restarts', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'duskboard-id-')), 'board.db')
  const db = '../server/db.js' // in a variable: db.js has no types
  const { openBoard } = await import(db)
  const first = openBoard(file)
  const id = first.id
  first.close()
  const again = openBoard(file)
  assert.equal(again.id, id)
  again.close()
  assert.match(id, /^[0-9a-f]{12}$/)
})

test("a block syncs only with its own board, and one that may be another board's waits for the person to choose", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-boards-'))
  const open = async (name: string) => {
    const { url, cli, stop } = await serve(join(dir, name))
    t.after(stop)
    cli('add-user', 'tester')
    const token = cli('add-token', 'tester')
    const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + token }
    const call = async (tool: string, args: object) =>
      (await (await fetch(url + '/agent', { method: 'POST', headers, body: JSON.stringify({ tool, args }) })).json()).value
    const plan = async () => (await (await fetch(url + '/api/plan', { headers })).json())
    await call('create_task', { title: 'First save, not logged' })
    return { url, token, call, plan }
  }
  const team = await open('team')
  const personal = await open('personal')
  const teamBoard = (await team.plan()).board
  const personalBoard = (await personal.plan()).board
  assert.match(teamBoard, /^[0-9a-f]{12}$/)
  assert.notEqual(teamBoard, personalBoard)
  assert.equal((await team.plan()).board, teamBoard)
  const items = [{ text: 'Build', checked: false }, { text: 'Test', checked: false }]
  const { task: ship } = await team.call('create_task', { title: 'Ship the app', repos: ['app'], items })
  await personal.call('create_task', { title: 'Personal errand', repos: ['app'] })

  const repo = join(dir, 'app')
  await mkdir(join(repo, '.git'), { recursive: true })
  const file = join(repo, 'TODO.md')
  await writeFile(file, '# Notes\n\n' + emptyTodo)
  const worker = '../electron/todo.js'
  const { claimBlock, syncTodos } = await import(worker)
  type Board = typeof team
  const sync = (board: Board, send: typeof fetch = fetch) =>
    syncTodos({ address: board.url, token: board.token, fetch: send }, [{ path: repo, names: ['app'] }], today)
  const todo = () => readFile(file, 'utf8')
  const clear = { messages: [], failures: [], claims: [] }

  // An empty block goes to the first board that syncs it.
  assert.deepEqual(await sync(team), { ...clear, messages: [`Duskboard updated ${file}.`] })
  assert.match(await todo(), new RegExp(`^# Notes\\n\\n# TODO\\n\\n<!-- duskboard:start v2 board=${teamBoard}:[^]+## Ship the app`))
  assert.deepEqual((await team.plan()).drift, {})

  // Another board leaves the block alone, unsynced tick included, and its own changes stay pending.
  const ticked = tick(await todo(), 'Test')
  await writeFile(file, ticked)
  assert.deepEqual(await sync(personal), clear)
  assert.equal(await todo(), ticked)
  assert.deepEqual((await personal.plan()).drift, { app: 1 })
  const back = await sync(team)
  assert.deepEqual([back.failures, back.claims], [[], []])
  assert.deepEqual((await team.plan()).plan.tasks.find((t: Task) => t.id === ship.id).items, [items[0], { ...items[1], checked: true }])

  // A filled block from before boards had ids may be another board's: that board only reads, and the person chooses.
  // It records only that this copy has no block of its own.
  const legacy = (await todo()).replace(/^<!-- duskboard:start v2 board=\w+:/m, '<!-- duskboard:start:')
  await writeFile(file, legacy)
  const routes: string[] = []
  const counted: typeof fetch = (input, init) => {
    const body = init?.body && JSON.parse(String(init.body))
    routes.push(new URL(String(input)).pathname + (body?.tool ? ' ' + body.tool : body?.clones ? ' ' + JSON.stringify(body.clones.map((c: { version: unknown }) => c.version)) : ''))
    return fetch(input, init)
  }
  const message = `${repo}: TODO.md has tasks that aren't on this board, so Duskboard won't sync it here until someone ` +
    'chooses this board for it in the desktop app, or empties its block.'
  assert.deepEqual(await sync(personal, counted), { ...clear, claims: [{ path: repo, file: 'TODO.md', message }] })
  assert.deepEqual(routes, ['/agent repo_changes', '/api/plan', '/api/synced [null]'])
  assert.equal(await todo(), legacy)
  // The board that has every task in it takes it without asking.
  assert.deepEqual((await sync(team)).claims, [])
  assert.match(await todo(), new RegExp(`board=${teamBoard}:`))

  // Choosing the other board changes only the opening line. Then the first board leaves it alone, and the chosen one
  // replaces the first board's tasks with its own.
  await writeFile(file, legacy)
  assert.equal(await claimBlock({ address: personal.url, token: personal.token }, repo, 'TODO.md'), 'TODO.md now syncs with this board.')
  assert.equal(await todo(), legacy.replace(/^<!-- duskboard:start:.*$/m, line => line.replace('start:', `start v2 board=${personalBoard}:`)))
  assert.deepEqual(await sync(team), clear)
  const chosen = await sync(personal)
  assert.deepEqual([chosen.failures, chosen.claims], [[], []])
  assert.match(await todo(), /^# Notes\n\n# TODO\n\n<!-- duskboard:start v2[^]+## Personal errand/)
  assert.doesNotMatch(await todo(), /Ship the app/)
  assert.deepEqual((await personal.plan()).drift, {})

  // A server from before boards had ids can't tell whose a bound block is.
  const outdated: typeof fetch = async (input, init) => {
    const response = await fetch(input, init)
    if (new URL(String(input)).pathname !== '/api/plan') return response
    const body = await response.json()
    delete body.board
    return Response.json(body)
  }
  assert.match((await sync(personal, outdated)).failures[0], /Update Duskboard's server/)
  await writeFile(file, legacy)
  await assert.rejects(claimBlock({ address: personal.url, token: personal.token, fetch: outdated }, repo, 'TODO.md'), /Update Duskboard's server/)
  assert.equal(await todo(), legacy)
})

test("a board that keeps planning files local gives each clone its own, which Git ignores and never pauses", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-local-'))
  const { url, cli, stop } = await serve(join(dir, 'server'))
  t.after(stop)
  const password = cli('add-user', 'tester')
  const login = await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'tester', password }) })
  const cookie = login.headers.get('set-cookie')!.split(';')[0]
  const token = cli('add-token', 'tester')
  const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + token }
  const call = async (tool: string, args: object) =>
    (await (await fetch(url + '/agent', { method: 'POST', headers, body: JSON.stringify({ tool, args }) })).json()).value
  const plan = async () => (await (await fetch(url + '/api/plan', { headers })).json())
  await call('create_task', { title: 'First save, not logged' })

  const repo = join(dir, 'app')
  await mkdir(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  git('init', '--quiet')
  const worker = '../electron/todo.js'
  const { claimBlock, localFile, syncTodos } = await import(worker)
  const sync = () => syncTodos({ address: url, token }, [{ path: repo, names: ['app'] }], today)
  const local = localFile(repo)
  const read = () => readFile(local, 'utf8')
  const clear = { messages: [], failures: [], claims: [] }

  // A board that keeps them in TODO.md leaves a repo without markers alone, tasks or not.
  const items = [{ text: 'Build', checked: false }, { text: 'Test', checked: false }]
  const { task: ship } = await call('create_task', { title: 'Ship the app', repos: ['app'], items })
  assert.deepEqual(await sync(), clear)
  assert.deepEqual(await readdir(repo), ['.git'])

  // Once the board keeps them local, the clone gets its own file, ignored through .git/info/exclude.
  const choose = (planningFiles: string) => fetch(url + '/api/planning-files', { method: 'POST',
    headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ planningFiles }) })
  assert.equal((await choose('local')).status, 200)
  const board = (await plan()).board
  assert.deepEqual(await sync(), { ...clear, messages: [`Duskboard created ${local}, which Git ignores.`, `Duskboard updated ${local}.`] })
  assert.match(await read(), new RegExp(`^# Duskboard\\n\\nThis file is on this computer only[^]+<!-- duskboard:start v2 board=${board}:[^]+## Ship the app`))
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '')
  assert.match(await readFile(join(repo, '.git', 'info', 'exclude'), 'utf8'), /\n\/\.duskboard\/\n$/)
  assert.deepEqual((await plan()).drift, {})

  // Its edits reach the board.
  await writeFile(local, tick(await read(), 'Build'))
  assert.deepEqual((await sync()).messages, ['Applied a change from .duskboard/TODO.md to the board.', `Duskboard updated ${local}.`])
  assert.deepEqual((await plan()).plan.tasks.find((task: Task) => task.id === ship.id).items, [{ ...items[0], checked: true }, items[1]])

  // A tracked block may sit beside it. During a rebase that one waits, while Git leaves the ignored file alone, so it
  // keeps syncing. A change is handled only once both reflect it.
  const todo = join(repo, 'TODO.md')
  await writeFile(todo, emptyTodo)
  await mkdir(join(repo, '.git', 'rebase-merge'))
  await call('update_task', { id: ship.id, title: 'Ship the app today' })
  const paused = await sync()
  assert.deepEqual(paused.failures, [`${repo}: Sync is paused until the rebase in progress finishes.`])
  assert.deepEqual(paused.messages, [`Duskboard updated ${local}.`])
  assert.match(await read(), /## Ship the app today/)
  assert.equal(await readFile(todo, 'utf8'), emptyTodo)
  assert.deepEqual((await plan()).drift, { app: 1 })
  await rm(join(repo, '.git', 'rebase-merge'), { recursive: true })
  assert.deepEqual(await sync(), { ...clear, messages: [`Duskboard updated ${todo}.`] })
  assert.match(await readFile(todo, 'utf8'), new RegExp(`board=${board}:[^]+## Ship the app today`))
  assert.deepEqual((await plan()).drift, {})

  // With a block of this board in TODO.md, a deleted local file stays deleted. Without, it comes back, excluded once.
  await rm(join(repo, '.duskboard'), { recursive: true })
  assert.deepEqual(await sync(), clear)
  await rm(todo)
  assert.deepEqual((await sync()).messages, [`Duskboard created ${local}, which Git ignores.`, `Duskboard updated ${local}.`])
  assert.equal((await readFile(join(repo, '.git', 'info', 'exclude'), 'utf8')).match(/\/\.duskboard\//g)!.length, 1)
  assert.equal(await claimBlock({ address: url, token }, repo, '.duskboard/TODO.md'), '.duskboard/TODO.md now syncs with this board.')
  await assert.rejects(claimBlock({ address: url, token }, repo, 'TODO.md'), /TODO.md has no Duskboard block/)

  // A file there without markers is someone's own, and stays as it is.
  await writeFile(local, '# My notes\n')
  assert.deepEqual(await sync(), clear)
  assert.equal(await read(), '# My notes\n')

  // A linked worktree never gets one.
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'start')
  git('worktree', 'add', '--quiet', join(dir, 'tree'))
  const tree = await syncTodos({ address: url, token }, [{ path: join(dir, 'tree'), names: ['app'] }], today)
  assert.deepEqual(tree, clear)
  assert.deepEqual(await readdir(join(dir, 'tree')), ['.git'])
})

test("each person's drift counts what their own copies of a repo don't show, whoever else has synced", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-copies-'))
  const { url, cli, stop } = await serve(join(dir, 'server'))
  t.after(stop)
  cli('add-user', 'alice')
  cli('add-user', 'bob')
  const person = (name: string) => {
    const token = cli('add-token', name)
    const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + token }
    return {
      token,
      call: async (tool: string, args: object) =>
        (await (await fetch(url + '/agent', { method: 'POST', headers, body: JSON.stringify({ tool, args }) })).json()).value,
      drift: async () => (await (await fetch(url + '/api/plan', { headers })).json()).drift,
      // Every drift the page's live updates bring, in order.
      events: async () => {
        const reader = (await fetch(url + '/api/events', { headers })).body!.pipeThrough(new TextDecoderStream()).getReader()
        t.after(() => reader.cancel())
        const drifts: Record<string, number>[] = []
        void (async () => {
          let buffer = ''
          for (;;) {
            const { value, done } = await reader.read()
            if (done) return
            buffer += value
            while (buffer.includes('\n\n')) {
              const [event, ...rest] = buffer.split('\n\n')
              buffer = rest.join('\n\n')
              if (event.startsWith('data: ')) drifts.push(JSON.parse(event.slice(6)).drift)
            }
          }
        })().catch(() => undefined)
        return drifts
      },
    }
  }
  const alice = person('alice')
  const bob = person('bob')
  await alice.call('create_task', { title: 'First save, not logged' })
  const { task: ship } = await alice.call('create_task', { title: 'Ship the app', repos: ['app'] })
  const copy = async (name: string) => {
    const path = join(dir, name, 'app')
    await mkdir(join(path, '.git'), { recursive: true })
    await writeFile(join(path, 'TODO.md'), emptyTodo)
    return path
  }
  const desk = await copy('alice-desk')
  const laptop = await copy('alice-laptop')
  const bobs = await copy('bob')
  const worker = '../electron/todo.js'
  const { cloneId, syncTodos } = await import(worker)
  const sync = async (who: typeof alice, path: string, send: typeof fetch = fetch) =>
    syncTodos({ address: url, token: who.token, fetch: send }, [{ path, names: ['app'] }], today)
  const clear = { failures: [], claims: [] }
  for (const [who, path] of [[alice, desk], [alice, laptop], [bob, bobs]] as const)
    assert.deepEqual({ ...await sync(who, path), messages: [] }, { ...clear, messages: [] })
  assert.deepEqual([await alice.drift(), await bob.drift()], [{}, {}])

  // A change waits on everyone's copies. Bob's sync handles it for Bob, while Alice's copies still don't show it, live too.
  const live = await alice.events()
  const settled = async (drift: object) => {
    for (let i = 0; i < 40 && !isDeepStrictEqual(live.at(-1), drift); i++) await new Promise(resolve => setTimeout(resolve, 50))
    assert.deepEqual(live.at(-1), drift)
  }
  await settled({})
  await bob.call('update_task', { id: ship.id, title: 'Ship the app today' })
  await settled({ app: 1 })
  assert.deepEqual([await alice.drift(), await bob.drift()], [{ app: 1 }, { app: 1 }])
  const before = live.length
  await sync(bob, bobs)
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.ok(live.length > before)
  assert.deepEqual(new Set(live.slice(before).map(drift => JSON.stringify(drift))), new Set(['{"app":1}']))
  assert.deepEqual([await alice.drift(), await bob.drift()], [{ app: 1 }, {}])

  // Alice's count follows her copy furthest behind.
  await sync(alice, desk)
  assert.deepEqual(await alice.drift(), { app: 1 })
  await sync(alice, laptop)
  await settled({})
  assert.deepEqual(await alice.drift(), {})

  // A copy without a block of this board stops counting, and so does one that hasn't synced in 30 days.
  await alice.call('update_task', { id: ship.id, title: 'Ship it' })
  await sync(alice, desk)
  assert.deepEqual(await alice.drift(), { app: 1 })
  await writeFile(join(laptop, 'TODO.md'), '# Notes\n')
  await sync(alice, laptop)
  assert.deepEqual(await alice.drift(), {})
  await alice.call('update_task', { id: ship.id, title: 'Ship it now' })
  assert.deepEqual(await alice.drift(), { app: 1 })
  const db = new DatabaseSync(join(dir, 'server', 'test.db'))
  db.prepare('UPDATE clones SET seen = 0 WHERE id = ?').run(cloneId(desk))
  db.close()
  // Then the repo counts what no sync has handled, as for someone without copies.
  await sync(bob, bobs)
  assert.deepEqual(await alice.drift(), {})

  // The same folder in another spelling is the same copy, except on Linux, where it is another folder. A server from
  // before copies were recorded syncs as before.
  assert.equal(cloneId(desk.toUpperCase()) === cloneId(desk), process.platform !== 'linux')
  assert.notEqual(cloneId(laptop), cloneId(desk))
  const older: typeof fetch = async (input, init) =>
    new URL(String(input)).pathname === '/api/synced' ? new Response('{"error":"Not found."}', { status: 404 }) : fetch(input, init)
  await alice.call('update_task', { id: ship.id, title: 'Ship it today' })
  assert.deepEqual((await sync(alice, desk, older)).failures, [])
  const synced = (body: unknown) => fetch(url + '/api/synced', { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + alice.token } })
  assert.equal((await synced({ clones: [{ id: 'short', names: ['app'], version: 1 }] })).status, 400)
  assert.equal((await synced({ clones: [{ id: cloneId(desk), names: ['app'], version: 999 }] })).status, 400)
  assert.equal((await synced({ clones: [{ id: cloneId(desk), names: [], version: 1 }] })).status, 400)
  assert.equal((await synced({ clones: [{ id: cloneId(desk), version: null }] })).status, 204)
})
