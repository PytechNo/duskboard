// Finds git repositories on this computer and names each the way the board does (repoId in src/model.ts): by its
// remote, so a task's repo matches on every computer whatever the folder, else by its folder name.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { repoId } from '../src/model.ts'

// Folders whose subfolders are repositories: DUSKBOARD_REPOS, several joined like PATH, else Documents\GitHub.
export const roots = () => (process.env.DUSKBOARD_REPOS || path.join(os.homedir(), 'Documents', 'GitHub'))
  .split(path.delimiter).filter(Boolean)

// The remote in a repository's git config: origin, else the first one. A worktree's .git file points to the main repo's.
export function remoteUrl(top) {
  let git = path.join(top, '.git')
  if (statSync(git).isFile()) {
    git = path.resolve(top, readFileSync(git, 'utf8').match(/^gitdir:\s*(.+)$/m)[1].trim())
    const common = path.join(git, 'commondir')
    if (existsSync(common)) git = path.resolve(git, readFileSync(common, 'utf8').trim())
  }
  const remotes = [...readFileSync(path.join(git, 'config'), 'utf8').matchAll(/^\s*\[remote "([^"]+)"\]([^[]*)/gm)]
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
export function localRepos() {
  const found = new Map()
  for (const root of roots()) {
    let names = []
    try { names = readdirSync(root) } catch { /* a root that doesn't exist holds nothing */ }
    for (const name of names) {
      const dir = path.join(root, name)
      if (!existsSync(path.join(dir, '.git'))) continue
      found.set(repoAt(dir).id, dir)
      if (!found.has(name)) found.set(name, dir)
    }
  }
  return found
}
