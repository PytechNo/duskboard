import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('repos on this computer are found and named by their remote, and only main checkouts are listed', async () => {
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
  // A worktree beside the main checkout sorts after it, and would take over the repository's id.
  const sideGitdir = join(root, 'app', '.git', 'worktrees', 'app-feature')
  await mkdir(sideGitdir, { recursive: true })
  await writeFile(join(sideGitdir, 'commondir'), '../..\n')
  await mkdir(join(root, 'app-feature'))
  await writeFile(join(root, 'app-feature', '.git'), 'gitdir: ../app/.git/worktrees/app-feature\n')
  // A submodule's .git file points to a repository of its own, without commondir.
  const moduleGitdir = join(root, 'app', '.git', 'modules', 'kit')
  await mkdir(moduleGitdir, { recursive: true })
  await writeFile(join(moduleGitdir, 'config'), '[remote "origin"]\n\turl = https://github.com/me/kit.git\n')
  await mkdir(join(root, 'kit'))
  await writeFile(join(root, 'kit', '.git'), `gitdir: ${moduleGitdir}\n`)

  process.env.DUSKBOARD_REPOS = root
  const file = '../electron/repos.js' // in a variable: repos.js has no types
  const { linkedWorktree, localRepos, repoAt } = await import(file)
  assert.deepEqual(repoAt(join(tree, 'src')), { id: 'github.com/me/app', path: tree })
  assert.deepEqual(repoAt(join(root, 'app-feature')), { id: 'github.com/me/app', path: join(root, 'app-feature') })
  assert.deepEqual(repoAt(join(root, 'local')), { id: 'local', path: join(root, 'local') })
  assert.deepEqual([tree, join(root, 'app-feature'), join(root, 'app'), join(root, 'kit'), join(root, 'notes')]
    .map(linkedWorktree), [true, true, false, false, false])
  assert.deepEqual(Object.fromEntries(localRepos()), { 'github.com/me/app': join(root, 'app'), app: join(root, 'app'),
    'github.com/me/kit': join(root, 'kit'), kit: join(root, 'kit'), local: join(root, 'local') })
})
