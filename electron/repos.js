// Finds git repositories on this computer and names each the way the board does (repoId in src/model.ts): by its
// remote, so a task's repo matches on every computer whatever the folder, else by its folder name.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { repoId } from '../src/model.ts'

// Folders whose subfolders are repositories: DUSKBOARD_REPOS, several joined like PATH, else the ones chosen on the
// desktop app's Repos page, else Documents\GitHub.
let chosen = () => undefined
export const chooseRoots = read => { chosen = read }
export function roots() {
  if (process.env.DUSKBOARD_REPOS) return process.env.DUSKBOARD_REPOS.split(path.delimiter).filter(Boolean)
  const folders = chosen()
  const usable = Array.isArray(folders) ? folders.filter(folder => typeof folder === 'string' && path.isAbsolute(folder)) : []
  return usable.length ? usable : [path.join(os.homedir(), 'Documents', 'GitHub')]
}

// Git's own file, found in PATH. Started by name in a repository's folder, Windows would first run a git.exe the
// repository itself holds. A Mac app opened from the Finder gets a PATH without Homebrew.
export function gitPath() {
  const name = process.platform === 'win32' ? 'git.exe' : 'git'
  return [...(process.env.PATH ?? '').split(path.delimiter).map(dir => dir.replace(/^"(.*)"$/, '$1')),
    ...(process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [])]
    .filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, name)).find(file => existsSync(file))
}

// A checkout's own Git folder, and the one holding its config. A .git file points to the checkout's own folder: a linked
// worktree's names the main repository's in commondir, while a submodule's has no commondir and is a repository itself.
export function gitDirs(top) {
  let dir = path.join(top, '.git')
  if (statSync(dir).isFile()) dir = path.resolve(top, readFileSync(dir, 'utf8').match(/^gitdir:\s*(.+)$/m)[1].trim())
  const commondir = path.join(dir, 'commondir')
  const common = existsSync(commondir) ? path.resolve(dir, readFileSync(commondir, 'utf8').trim()) : dir
  return { dir, common, linked: common !== dir }
}

// Linked worktrees share their repository's id, and their branches must not carry planning-block rewrites,
// so only the main checkout syncs. A folder Git can't read counts as a checkout of its own.
export function linkedWorktree(top) {
  try { return gitDirs(top).linked } catch { return false }
}

// The remote in a repository's git config: origin, else the first one. A worktree's .git file points to the main repo's.
export function remoteUrl(top) {
  const remotes = [...readFileSync(path.join(gitDirs(top).common, 'config'), 'utf8').matchAll(/^\s*\[remote "([^"]+)"\]([^[]*)/gm)]
    .map(([, name, body]) => ({ name, url: body.match(/^\s*url\s*=\s*(.+?)\s*$/m)?.[1] })).filter(r => r.url)
  return (remotes.find(r => r.name === 'origin') ?? remotes[0])?.url
}

// The repository a folder is in: its id and top folder.
export function repoAt(dir) {
  for (let top = path.resolve(dir); ; top = path.dirname(top)) {
    if (existsSync(path.join(top, '.git'))) {
      let url
      try { url = remoteUrl(top) } catch { /* unreadable config: named by its folder */ }
      return { id: (url && repoId(url)) || path.basename(top), path: top }
    }
    if (path.dirname(top) === top) return undefined
  }
}

// Every repository in the roots, by id, and by folder name too for tasks saved before ids.
// A linked worktree beside its main checkout would otherwise take over the repository's id.
export function localRepos() {
  const found = new Map()
  for (const root of roots()) {
    let names = []
    try { names = readdirSync(root) } catch { /* a root that doesn't exist holds nothing */ }
    for (const name of names) {
      const dir = path.join(root, name)
      if (!existsSync(path.join(dir, '.git')) || linkedWorktree(dir)) continue
      found.set(repoAt(dir).id, dir)
      if (!found.has(name)) found.set(name, dir)
    }
  }
  return found
}

// The same repositories, each folder once with every name tasks may give it.
export function localClones() {
  const dirs = new Map()
  for (const [name, dir] of localRepos()) dirs.set(dir, [...dirs.get(dir) ?? [], name])
  return [...dirs].map(([dir, names]) => ({ path: dir, names }))
}
