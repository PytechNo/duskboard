import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { ago, canUpdate, describeRepo, missingRepos, type LocalRepo } from '../src/clones.ts'

const files = ['../electron/git.js', '../electron/repos.js'] // in variables: they have no types
const { cloneRepo, cloneUrl, fetchRepos, parseStatus, reason, repoStatuses, updateRepos } = await import(files[0])
const { chooseRoots, localClones, roots } = await import(files[1])

// Git without this computer's own settings, and with example.test standing for a folder of bare repositories.
const top = mkdtempSync(join(tmpdir(), 'duskboard-git-'))
const remotes = join(top, 'remotes')
mkdirSync(remotes)
writeFileSync(join(top, 'gitconfig'), '[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n' +
  `[url "${remotes.replaceAll('\\', '/')}/"]\n\tinsteadOf = https://example.test/me/\n`)
Object.assign(process.env, { GIT_CONFIG_GLOBAL: join(top, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' })
const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim()
const commit = (dir: string, file: string, text = file) => {
  writeFileSync(join(dir, file), text)
  git(dir, 'add', file)
  git(dir, 'commit', '--quiet', '-m', file)
}
// A repositories folder, and a way to add a remote with a clone of it there. push adds a commit from another computer.
function computer() {
  const root = mkdtempSync(join(top, 'repos-'))
  process.env.DUSKBOARD_REPOS = root
  const add = (name: string) => {
    const other = join(mkdtempSync(join(top, 'other-')), name)
    mkdirSync(other)
    git(other, 'init', '--quiet')
    commit(other, 'first.txt')
    git(top, 'clone', '--quiet', '--bare', other, join(remotes, name))
    git(other, 'remote', 'add', 'origin', `https://example.test/me/${name}`)
    git(root, 'clone', '--quiet', `https://example.test/me/${name}`)
    const push = (file: string, text?: string) => { commit(other, file, text); git(other, 'push', '--quiet', 'origin', 'main') }
    return { dir: join(root, name), push }
  }
  return { root, add }
}
const byName = async () => Object.fromEntries((await repoStatuses() as LocalRepo[]).map(repo => [basename(repo.path), repo]))
const clonesAt = (...dirs: string[]) => localClones().filter((clone: { path: string }) => dirs.includes(clone.path))

const facts: LocalRepo = { id: 'github.com/me/app', path: '/r/app', names: ['github.com/me/app', 'app'], remote: true, branch: 'main',
  upstream: 'followed', ahead: 0, behind: 0, changes: 0, files: [], fetched: 1000 }
const say = (change: Partial<LocalRepo>, now = 2000) => { const { group, text } = describeRepo({ ...facts, ...change }, now); return `${group}: ${text}` }

test('a clone is up to date only when its remote answered within a day, and what stands in the way is named', () => {
  assert.equal(say({}), 'Up to date: Up to date')
  assert.equal(say({}, 1000 + 25 * 3600e3), 'Not checked: Last checked 1 day ago')
  assert.equal(say({ fetched: undefined }), 'Not checked: Not checked yet')
  assert.equal(say({ failed: 'No answer.' }), 'Not checked: No answer.')
  assert.equal(say({ remote: false, upstream: 'none' }), 'Not checked: No remote to check')
  assert.equal(say({ behind: 1 }), 'Behind: 1 commit behind')
  assert.equal(say({ behind: 3, ahead: 1, changes: 2 }), 'Behind: 3 commits behind · 1 commit not pushed, 2 uncommitted changes')
  assert.equal(say({ ahead: 2, changes: 1 }), 'Unfinished work: 2 commits not pushed, 1 uncommitted change')
  assert.equal(say({ upstream: 'none' }), "Unfinished work: This branch isn't linked to one on the remote")
  assert.equal(say({ upstream: 'gone' }), 'Unfinished work: Its remote branch was deleted')
  assert.equal(say({ operation: 'rebase', branch: '' }), 'Unfinished work: A rebase is in progress')
  assert.equal(say({ branch: '', upstream: 'none' }), 'Not checked: No branch is checked out')
  assert.deepEqual([{ behind: 1 }, {}, { behind: 1, ahead: 1 }, { behind: 1, changes: 1 }, { behind: 1, operation: 'merge' }, { behind: 1, error: 'x' }]
    .map(change => canUpdate({ ...facts, ...change })), [true, false, false, false, false, false])
  assert.deepEqual([0, 5, 60 * 5, 60 * 24 * 3].map(minutes => ago(0, minutes * 60e3)), ['just now', '5 min ago', '5 h ago', '3 days ago'])
})

test('repos that unfinished tasks list and no folder holds are missing, by id or by old folder name', () => {
  const task = (status: string, ...repos: string[]) => ({ status, repos })
  assert.deepEqual(missingRepos([task('To do', 'github.com/me/app', 'github.com/me/site'), task('Waiting', 'app', 'old'),
    task('In progress', 'github.com/me/zoo', 'github.com/me/site'), task('Done', 'github.com/me/finished')], [facts]),
  [{ id: 'github.com/me/site', tasks: 2 }, { id: 'github.com/me/zoo', tasks: 1 }, { id: 'old', tasks: 1 }])
})

test('git status is read whatever the file names hold', () => {
  assert.deepEqual(parseStatus('# branch.oid 1\n# branch.head fix/a b\n# branch.upstream origin/main\n# branch.ab +2 -13\n' +
    '1 .M N... 100644 100644 100644 a b notes to self.md\n2 R. N... 100644 100644 100644 a b R100 new name.md\told name.md\n' +
    'u UU N... 100644 100644 100644 100644 a b c both.md\n? loose file.txt\n'),
  { branch: 'fix/a b', upstream: 'followed', ahead: 2, behind: 13, changes: 4,
    files: ['notes to self.md', 'new name.md', 'both.md', 'loose file.txt'] })
  assert.equal(parseStatus('# branch.head (detached)\n').branch, '')
  assert.equal(parseStatus('# branch.head main\n# branch.upstream origin/main\n').upstream, 'gone')
})

test("Git's reason fits on a line and never shows the sign-in in an address", () => {
  assert.equal(reason({ code: 128 }, "remote: Repository not found.\nfatal: repository 'https://me:secret@example.test/x/' not found\n"),
    "repository 'https://example.test/x/' not found")
  assert.match(reason({ code: 128 }, "fatal: could not read Username for 'https://github.com': terminal prompts disabled\n"), /isn't signed in/)
  assert.equal(reason({ killed: true }, ''), 'Git took too long to answer.')
  assert.equal(reason({ code: 3 }, ''), 'Git stopped with code 3.')
})

test('a check finds what is behind, and an update moves only clean clones forward', async () => {
  const { add } = computer()
  const [clean, dirty, ahead, loose] = ['clean', 'dirty', 'ahead', 'loose'].map(add)
  for (const { push } of [clean, dirty, ahead, loose]) push('second.txt')
  writeFileSync(join(dirty.dir, 'first.txt'), 'my edit')
  commit(ahead.dir, 'mine.txt')
  writeFileSync(join(loose.dir, 'second.txt'), 'mine, not in Git')
  // Nothing was asked yet, so nothing claims to be up to date.
  assert.equal(describeRepo((await byName()).clean, Date.now()).text, 'Not checked yet')
  assert.equal(await fetchRepos(), 4)
  assert.equal(await fetchRepos(3600e3), 0, 'an hourly check leaves out those just checked')
  let repos = await byName()
  assert.deepEqual(Object.values(repos).map(repo => [basename(repo.path), repo.behind, repo.ahead, repo.changes, canUpdate(repo)]),
    [['ahead', 1, 1, 0, false], ['clean', 1, 0, 0, true], ['dirty', 1, 0, 1, false], ['loose', 1, 0, 1, false]])
  assert.equal(existsSync(join(clean.dir, 'second.txt')), false, 'a check changes no files')

  // More arrives after the check: an update asks again first. Asked for all four, it moves only the clean one.
  clean.push('third.txt')
  const heads = [dirty, ahead, loose].map(({ dir }) => git(dir, 'rev-parse', 'HEAD'))
  const { updated, failures } = await updateRepos(clonesAt(clean.dir, dirty.dir, ahead.dir, loose.dir))
  assert.equal(updated, 1)
  assert.deepEqual(failures, { [dirty.dir]: '1 uncommitted change.', [ahead.dir]: '1 commit not pushed.', [loose.dir]: '1 uncommitted change.' })
  assert.equal(readFileSync(join(clean.dir, 'third.txt'), 'utf8'), 'third.txt')
  assert.equal(git(clean.dir, 'rev-list', '--merges', '--count', 'HEAD'), '0')
  assert.deepEqual([dirty, ahead, loose].map(({ dir }) => git(dir, 'rev-parse', 'HEAD')), heads)
  assert.equal(readFileSync(join(dirty.dir, 'first.txt'), 'utf8'), 'my edit')
  assert.equal(readFileSync(join(loose.dir, 'second.txt'), 'utf8'), 'mine, not in Git')
  repos = await byName()
  assert.equal(describeRepo(repos.clean, Date.now()).group, 'Up to date')
})

test("a repo whose remote doesn't answer says so instead of looking up to date, until it answers", async () => {
  const { add } = computer()
  const { dir } = add('gone')
  await fetchRepos()
  assert.equal(describeRepo((await byName()).gone, Date.now()).group, 'Up to date')
  git(dir, 'remote', 'set-url', 'origin', join(remotes, 'nowhere'))
  await fetchRepos()
  const failed = describeRepo((await byName()).gone, Date.now())
  assert.equal(failed.group, 'Not checked')
  assert.match(failed.text, /nowhere/)
  assert.equal(await fetchRepos(3600e3), 0, 'the hourly check waits before asking again')
  assert.match((await updateRepos(clonesAt(dir))).failures[dir], /nowhere/)
  git(dir, 'remote', 'set-url', 'origin', 'https://example.test/me/gone')
  await fetchRepos()
  assert.equal(describeRepo((await byName()).gone, Date.now()).group, 'Up to date')
})

test('a rebase in progress, a detached commit and a broken .git are left alone', async () => {
  const { root, add } = computer()
  const rebasing = add('rebasing')
  commit(rebasing.dir, 'first.txt', 'here')
  rebasing.push('first.txt', 'there')
  git(rebasing.dir, 'fetch', '--quiet')
  assert.throws(() => git(rebasing.dir, 'rebase', 'origin/main'))
  const detached = add('detached')
  git(detached.dir, 'checkout', '--quiet', '--detach')
  // Without a ceiling, Git would answer for the repository around the folder.
  git(root, 'init', '--quiet')
  mkdirSync(join(root, 'broken', '.git'), { recursive: true })
  const repos = await byName()
  assert.equal(repos.rebasing.operation, 'rebase')
  assert.equal(repos.detached.branch, '')
  assert.match(repos.broken.error!, /not a git repository/)
  assert.equal(Object.keys((await updateRepos(clonesAt(rebasing.dir, detached.dir, join(root, 'broken')))).failures).length, 3)
})

test('Git is started from PATH, never from a git.exe the repository holds', { skip: process.platform !== 'win32' }, async () => {
  const { add } = computer()
  const { dir } = add('trap')
  copyFileSync(join(process.env.SystemRoot!, 'System32', 'whoami.exe'), join(dir, 'git.exe'))
  const guard = process.env.NoDefaultCurrentDirectoryInExePath
  delete process.env.NoDefaultCurrentDirectoryInExePath
  try {
    assert.throws(() => execFileSync('git', ['--version'], { cwd: dir, stdio: 'pipe' }), 'by name, the trap runs')
    const { trap } = await byName()
    assert.equal(trap.error, undefined)
    assert.deepEqual(trap.files, ['git.exe'])
  } finally { if (guard !== undefined) process.env.NoDefaultCurrentDirectoryInExePath = guard }
})

test('a clone address is a plain host and path, reached the way this computer reaches that host', () => {
  assert.equal(cloneUrl('github.com/me/app', []), 'https://github.com/me/app')
  assert.equal(cloneUrl('github.com/me/.github', []), 'https://github.com/me/.github')
  assert.equal(cloneUrl('github.com/me/app', ['git@github.com:Me/Other.git']), 'git@github.com:me/app')
  assert.equal(cloneUrl('github.com/me/app', ['git@gitlab.com:me/other.git']), 'https://github.com/me/app')
  assert.equal(cloneUrl('git.example.com/me/app', ['ssh://git@git.example.com:2222/me/other']), 'ssh://git@git.example.com:2222/me/app')
  assert.equal(cloneUrl('git.example.com/me/app', ['https://me:token@git.example.com:8443/me/other.git']), 'https://git.example.com:8443/me/app')
  for (const id of ['app', 'github.com', 'github.com/me/.git', 'github.com/me/..', 'github.com/-u/app', '--upload-pack=x/me/app',
    'ext::sh/me/app', 'github.com/me/a b', 'github.com/me/app?x', 'intranet/me/app']) assert.equal(cloneUrl(id, []), undefined, id)
})

test('a missing repo is cloned whole into the first folder, and nothing is left behind when it fails', async () => {
  const { root, add } = computer()
  add('here')
  git(top, 'clone', '--quiet', '--bare', join(root, 'here'), join(remotes, 'wanted'))
  assert.equal(await cloneRepo('example.test/me/wanted'), join(root, 'wanted'))
  assert.equal(readFileSync(join(root, 'wanted', 'first.txt'), 'utf8'), 'first.txt')
  const { wanted } = await byName()
  assert.equal(wanted.id, 'example.test/me/wanted')
  assert.equal(describeRepo(wanted, Date.now()).group, 'Up to date')
  await assert.rejects(cloneRepo('example.test/me/wanted'), /already exists/)
  await assert.rejects(cloneRepo('example.test/me/nowhere'), /nowhere/)
  await assert.rejects(cloneRepo('--upload-pack=x/me/app'), /isn't an address/)
  assert.deepEqual(readdirSync(root).sort(), ['here', 'wanted'])
})

test('chosen folders replace the default one, and DUSKBOARD_REPOS comes before both', () => {
  const [a, b] = [join(top, 'a'), join(top, 'b')]
  process.env.DUSKBOARD_REPOS = ''
  chooseRoots(() => [a, b, 'relative', 7])
  assert.deepEqual(roots(), [a, b])
  chooseRoots(() => [])
  assert.match(roots()[0], /Documents[\\/]GitHub$/)
  chooseRoots(() => [a])
  process.env.DUSKBOARD_REPOS = b + delimiter + a
  assert.deepEqual(roots(), [b, a])
})
