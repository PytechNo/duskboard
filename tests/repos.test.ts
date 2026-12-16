import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('repos on this computer are found and named by their remote, worktrees included', async () => {
  const root = await mkdtemp(join(tmpdir(), 'duskboard-repos-'))
  const repo = async (name: string, config: string) => {
    await mkdir(join(root, name, '.git'), { recursive: true })
    await writeFile(join(root, name, '.git', 'config'), config)
  }
  await repo('app', '[core]\n\tbare = false\n[remote "upstream"]\n\turl = https://github.com/someone/app.git\n' +
    '[remote "origin"]\n\turl = git@github.com:Me/App.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n')
  await repo('local', '[core]\n\tbare = false\n')
  await mkdir(join(root, 'notes'))
  // A worktree's .git file points into the main repo, whose config it shares.
  const gitdir = join(root, 'app', '.git', 'worktrees', 'wt')
  await mkdir(gitdir, { recursive: true })
  await writeFile(join(gitdir, 'commondir'), '../..\n')
  const tree = join(root, 'app', '.claude', 'worktrees', 'wt')
  await mkdir(join(tree, 'src'), { recursive: true })
  await writeFile(join(tree, '.git'), `gitdir: ${gitdir}\n`)

  process.env.DUSKBOARD_REPOS = root
  const file = '../electron/repos.js' // in a variable: repos.js has no types
  const { localRepos, repoAt } = await import(file)
  assert.deepEqual(repoAt(join(tree, 'src')), { id: 'github.com/me/app', path: tree })
  assert.deepEqual(repoAt(join(root, 'local')), { id: 'local', path: join(root, 'local') })
  assert.deepEqual(Object.fromEntries(localRepos()),
    { 'github.com/me/app': join(root, 'app'), app: join(root, 'app'), local: join(root, 'local') })
})
