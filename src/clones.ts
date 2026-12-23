// What the Repos page says about each clone on this computer, and which ones may be caught up. The desktop app reads the
// facts (electron/git.js) and uses the same rules before it touches a clone.
export type LocalRepo = {
  id: string
  path: string
  names: string[] // what tasks may call it: its id, and its folder from before ids
  remote: boolean
  branch: string // empty when no branch is checked out
  upstream: 'none' | 'gone' | 'followed'
  ahead: number
  behind: number
  changes: number
  files: string[] // the first few changed files
  operation?: string // a merge, rebase and so on in progress
  fetched?: number // when Git last heard from the remote
  failed?: string // why the last check didn't get through
  error?: string // why Git can't read the clone at all
}
export type RepoStatus = {
  folders: string[]
  fixed: boolean // DUSKBOARD_REPOS names the folders, so the app can't change them
  background: boolean
  checking: boolean
  repos: LocalRepo[]
}
export type RepoAction = 'check' | 'update' | 'clone' | 'open' | 'add-folder' | 'remove-folder' | 'background'
// failures: by folder, or by id for a clone that didn't happen.
export type RepoResult = { status: RepoStatus; message?: string; failures: Record<string, string> }

export const repoGroups = ['Behind', 'Unfinished work', 'Not checked', 'Up to date'] as const
export type RepoGroup = typeof repoGroups[number]

const day = 864e5
const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const uncommitted = (n: number) => count(n, 'uncommitted change')
const unpushed = (n: number) => count(n, 'commit') + ' not pushed'

// Why a clone can't simply move forward to its remote branch. Only a clean one with nothing of its own can: then Git
// adds the new commits and there is nothing to merge or lose.
export function blocked(repo: LocalRepo): string | undefined {
  if (repo.error) return repo.error
  if (repo.operation) return `A ${repo.operation} is in progress`
  if (!repo.branch) return 'No branch is checked out'
  if (repo.upstream !== 'followed') return "Its branch doesn't follow a remote branch"
  return [repo.ahead && unpushed(repo.ahead), repo.changes && uncommitted(repo.changes)].filter(Boolean).join(', ') || undefined
}
export const canUpdate = (repo: LocalRepo) => repo.behind > 0 && !blocked(repo)

export function ago(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60e3)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`
  return count(Math.floor(minutes / 60 / 24), 'day') + ' ago'
}

// A clone counts as up to date only when its remote answered within a day: Git alone can't tell "nothing new" from
// "never asked".
export function describeRepo(repo: LocalRepo, now: number): { group: RepoGroup; text: string } {
  const why = blocked(repo)
  if (repo.error) return { group: 'Not checked', text: repo.error }
  if (repo.behind) return { group: 'Behind', text: count(repo.behind, 'commit') + ' behind' + (why ? ` · ${why}` : '') }
  const work = [repo.operation && why, repo.ahead && unpushed(repo.ahead), repo.changes && uncommitted(repo.changes)].filter(Boolean)
  if (work.length) return { group: 'Unfinished work', text: work.join(', ') }
  if (!repo.remote) return { group: 'Not checked', text: 'No remote to check' }
  if (!repo.branch) return { group: 'Not checked', text: why! }
  if (repo.upstream === 'none') return { group: 'Unfinished work', text: "This branch isn't linked to one on the remote" }
  if (repo.upstream === 'gone') return { group: 'Unfinished work', text: 'Its remote branch was deleted' }
  if (repo.failed) return { group: 'Not checked', text: repo.failed }
  if (!repo.fetched) return { group: 'Not checked', text: 'Not checked yet' }
  if (now - repo.fetched > day) return { group: 'Not checked', text: 'Last checked ' + ago(repo.fetched, now) }
  return { group: 'Up to date', text: 'Up to date' }
}

// Repos that unfinished tasks list and no folder here holds, the ones with the most tasks first.
export function missingRepos(tasks: { status: string; repos: string[] }[], repos: LocalRepo[]) {
  const here = new Set(repos.flatMap(repo => [repo.id, ...repo.names]))
  const missing = new Map<string, number>()
  for (const task of tasks) if (task.status !== 'Done')
    for (const id of task.repos) if (!here.has(id)) missing.set(id, (missing.get(id) ?? 0) + 1)
  return [...missing].map(([id, tasks]) => ({ id, tasks })).sort((a, b) => b.tasks - a.tasks || a.id.localeCompare(b.id))
}
