// Where each clone on this computer stands against its remote, for the Repos page: checking it (git fetch), catching it
// up and cloning a missing one. Catching up only ever moves a clean clone forward. Nothing here merges, rebases, stashes
// or pushes, so it can't lose or publish anyone's work.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { repoId } from '../src/model.ts'
import { blocked, canUpdate } from '../src/clones.ts'
import { gitDirs, gitPath, localClones, remoteUrl, repoAt, roots } from './repos.js'
import { operationIn } from './todo.js'

// Nobody is at a terminal to answer Git, and a check of fifty repos must not open fifty sign-in windows: without a saved
// sign-in, Git fails and the page says so. An empty GIT_ASKPASS turns off every password helper Git would start.
const quiet = { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never' }
// A connection that stops answering ends by itself, so a download is never cut off for being large.
const patient = ['-c', 'http.lowSpeedLimit=1', '-c', 'http.lowSpeedTime=60']

function run(dir, args, { timeout, env } = {}) {
  return new Promise((resolve, reject) => {
    const git = gitPath()
    if (!git) return reject(new Error("Git isn't installed on this computer."))
    // The ceiling keeps Git from answering for a repository further up when this folder's own .git is broken.
    const child = execFile(git, args, { cwd: dir, windowsHide: true, timeout, maxBuffer: 64 * 1024 ** 2,
      env: { ...process.env, ...quiet, GIT_CEILING_DIRECTORIES: path.dirname(dir), ...env } },
    (error, stdout, stderr) => error ? reject(new Error(reason(error, stderr))) : resolve(stdout))
    child.stdin?.end()
  })
}

// Git's own explanation in one line, without the sign-in a remote's address may hold.
export function reason(error, stderr) {
  if (error.killed) return 'Git took too long to answer.'
  if (/could not read (username|password)|authentication failed|permission denied \(|user interactivity/i.test(stderr))
    return "Git isn't signed in to this repo's host, or can't open the repo."
  const lines = stderr.split('\n').map(line => line.trim()).filter(Boolean)
  const line = lines.find(line => /^(fatal|error): /.test(line)) ?? lines.at(-1) ?? `Git stopped with code ${error.code}.`
  return line.replace(/^(fatal|error): /, '').replace(/:\/\/[^@/\s]*@/g, '://')
}

// Runs a job for each item, a few at a time.
async function each(items, width, job) {
  const results = []
  const queue = [...items.entries()]
  await Promise.all(Array.from({ length: width }, async () => {
    for (let next; (next = queue.shift());) results[next[0]] = await job(next[1])
  }))
  return results
}

// git status --porcelain=v2 --branch: headers, then a line for each change with its path last.
export function parseStatus(text) {
  const result = { branch: '', upstream: 'none', ahead: 0, behind: 0, changes: 0, files: [] }
  for (const line of text.split('\n')) {
    const [, header, value] = line.match(/^# branch\.(\w+) (.+)$/) ?? []
    if (header === 'head') result.branch = value === '(detached)' ? '' : value
    else if (header === 'upstream') result.upstream = 'gone' // until ab says the remote branch is there
    else if (header === 'ab') {
      const [ahead, behind] = value.split(' ').map(n => Math.abs(Number(n)))
      Object.assign(result, { upstream: 'followed', ahead, behind })
    } else if (/^[12u?] /.test(line)) {
      result.changes++
      const at = { 1: 8, 2: 9, u: 10, '?': 1 }[line[0]]
      if (result.files.length < 5) result.files.push(line.split(' ').slice(at).join(' ').split('\t')[0])
    }
  }
  return result
}

// Checks that didn't get through, by folder, until one does.
const failed = new Map()

// When the remote last answered. A fetch that fails empties FETCH_HEAD and still changes its date.
function fetchedAt(dir) {
  const head = statSync(path.join(gitDirs(dir).dir, 'FETCH_HEAD'), { throwIfNoEntry: false })
  return head?.size ? head.mtimeMs : undefined
}

// A clone's remote, or nothing when it has none or its settings can't be read: git status then says why.
function remoteOf(dir) {
  try { return remoteUrl(dir) } catch { return undefined }
}

export async function repoStatus({ path: dir, names }) {
  const repo = { id: names[0], path: dir, names, remote: !!remoteOf(dir), ...parseStatus('') }
  try {
    repo.id = repoAt(dir).id
    // No optional locks: a look at the repo must not get in the way of a commit being made in it.
    Object.assign(repo, parseStatus(await run(dir, ['--no-optional-locks', '-c', 'core.quotePath=false',
      'status', '--porcelain=v2', '--branch'], { timeout: 30e3 })))
    repo.operation = operationIn(gitDirs(dir))
    repo.fetched = fetchedAt(dir)
    const failure = failed.get(dir)
    if (failure && !(repo.fetched > failure.at)) repo.failed = failure.message
  } catch (error) { repo.error = error.message }
  return repo
}

export const repoStatuses = async () => (await each(localClones(), 8, repoStatus))
  .sort((a, b) => a.id.split('/').pop().localeCompare(b.id.split('/').pop()))

// Asks the remote what's new. It changes only Git's own record of the remote's branches, never a branch or a file here.
async function fetchRepo(dir) {
  try {
    // Git's cleanup can take minutes and lock files, so it's left to the person's own commands.
    await run(dir, [...patient, '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', 'fetch', '--quiet'], { timeout: 5 * 60e3 })
    failed.delete(dir)
  } catch (error) {
    failed.set(dir, { at: Date.now(), message: error.message })
    throw error
  }
}

// Checks every clone with a remote, or only those not checked for this long.
export async function fetchRepos(age = 0) {
  const due = localClones().filter(({ path: dir }) => remoteOf(dir) &&
    Date.now() - Math.max(fetchedAt(dir) ?? 0, failed.get(dir)?.at ?? 0) >= age)
  await each(due, 4, ({ path: dir }) => fetchRepo(dir).catch(() => { /* kept in failed, for the page */ }))
  return due.length
}

// Moves one clone forward to its remote branch, and gives how many commits that added. Everything is read again first:
// the page may be minutes old. Git itself refuses if a file changes in between, and --ff-only if a merge would be needed.
export async function updateRepo(clone) {
  await fetchRepo(clone.path)
  const repo = await repoStatus(clone)
  const why = blocked(repo)
  if (why) throw new Error(why + '.')
  if (canUpdate(repo)) await run(clone.path, ['-c', 'merge.autoStash=false', 'merge', '--ff-only', '--quiet', '@{upstream}'])
  return repo.behind
}

export async function updateRepos(clones) {
  const failures = {}
  let updated = 0
  await each(clones, 4, async clone => {
    try { if (await updateRepo(clone)) updated++ } catch (error) { failures[clone.path] = error.message }
  })
  return { updated, failures }
}

// Where to clone a repo from, reached the way this computer reaches others on the same host: over SSH, or on a port of
// its own. Ids come from the board, where teammates write them too, so only a plain host and path make an address.
export function cloneUrl(id, urls) {
  const [host, ...parts] = id.split('/')
  if (!parts.length || ![host, ...parts].every(part => /^[a-z\d_~.][\w~.-]*$/i.test(part) && !/^\.+$/.test(part)) ||
    parts.at(-1).toLowerCase() === '.git') return
  const peers = urls.filter(url => repoId(url)?.startsWith(host + '/'))
  // Without the sign-in an address may hold: it isn't for copying into another clone's settings.
  const web = peers.map(url => url.match(/^(https?:\/\/)(?:[^@/]*@)?([^/]+\/)/i)).find(Boolean)
  const ssh = peers.map(url => url.match(/^ssh:\/\/[^/]+\//i) ?? url.match(/^(?:[^@/\\:]+@)?[^/\\:]+:(?!\/\/)/)).find(Boolean)
  const base = web ? web[1] + web[2] : ssh ? ssh[0] : host.includes('.') && `https://${host}/`
  return base ? base + parts.join('/') : undefined
}

// Clones into the first repositories folder. It lands there only once it's complete: until then it's one folder deeper,
// where neither this app nor an AI session takes it for a repository.
export async function cloneRepo(id) {
  const urls = localClones().flatMap(({ path: dir }) => remoteOf(dir) ?? [])
  const url = cloneUrl(id, urls)
  if (!url) throw new Error(`${id} isn't an address Duskboard can clone from.`)
  const [folder] = roots()
  const name = id.split('/').pop()
  const target = path.join(folder, name)
  if (existsSync(target)) throw new Error(`${target} already exists.`)
  mkdirSync(folder, { recursive: true })
  // A short name: Windows limits how long a path may be, and the repo's own paths come after it.
  const temp = mkdtempSync(path.join(folder, '.clone-'))
  try {
    // Someone just asked for this one repo, so Git may open its sign-in window.
    await run(temp, [...patient, 'clone', '--quiet', '--', url, name], { env: { GCM_INTERACTIVE: 'auto' } })
    // On Windows a virus scanner may still hold the new files for a moment.
    for (let tries = 0; ; tries++) try { renameSync(path.join(temp, name), target); break } catch (error) {
      if (tries === 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error
      await delay(250)
    }
  } finally { rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
  // The page counts a repo as checked once it was fetched, which cloning alone doesn't record.
  await fetchRepo(target).catch(() => { /* the page shows it */ })
  return target
}
