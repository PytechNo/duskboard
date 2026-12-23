// The Repos page, in the desktop app only: where each clone on this computer stands against its remote, and one button to
// catch up those that can move forward safely. What it shows stays on this computer.
import { useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, CircleCheck, CircleQuestionMark, CloudDownload, FolderCog, FolderGit2, FolderOpen, FolderPlus, PencilLine, X } from 'lucide-react'
import type { Task } from './model'
import { ago, canUpdate, describeRepo, missingRepos, repoGroups, type LocalRepo, type RepoAction, type RepoStatus } from './clones'
import { desktopError, Modal } from './ui'

export const reposScope = 'Repos'
// Older desktop apps don't have it. The page then stays hidden until the app updates itself.
export const hasRepos = () => !!window.duskboard?.repoStatus && !!window.duskboard.repoAction

const last = (id: string) => id.split('/').pop()!

export function useRepos(enabled: boolean, notify: (message: string) => void) {
  const desktop = enabled && hasRepos() ? window.duskboard : undefined
  const [status, setStatus] = useState<RepoStatus>()
  const [error, setError] = useState('')
  // What is running: an action, or an action on one repo. Others can start meanwhile.
  const [busy, setBusy] = useState<string[]>([])
  // Why the last try at a repo didn't work, by folder or id, until the next one.
  const [failures, setFailures] = useState<Record<string, string>>({})
  // An answer that started before a newer one would bring old numbers back.
  const asked = useRef(0)
  const show = (next: RepoStatus) => { asked.current++; setError(''); setStatus(next) }
  const refresh = () => {
    const mine = ++asked.current
    desktop?.repoStatus!().then(next => { if (mine === asked.current) show(next) }, (e: Error) => setError(desktopError(e)))
  }
  useEffect(() => {
    if (!desktop) return
    refresh()
    return desktop.onRepoStatus?.(show)
  }, [])
  async function act(action: RepoAction, value?: string | string[] | boolean) {
    const targets = ([] as unknown[]).concat(value ?? []).filter(v => typeof v === 'string')
    const keys = [action, ...targets.map(target => action + ':' + target)]
    setBusy(busy => [...busy, ...keys])
    setFailures(all => action === 'check' ? {} : Object.fromEntries(Object.entries(all).filter(([key]) => !targets.includes(key))))
    try {
      const result = await desktop!.repoAction!(action, value)
      show(result.status)
      setFailures(all => ({ ...all, ...result.failures }))
      const failed = Object.keys(result.failures).length
      const message = [result.message, failed && action === 'update' && `${failed} couldn't be updated`].filter(Boolean).join('. ')
      if (message) notify(message)
    } catch (e) { notify(desktopError(e as Error)) }
    finally {
      setBusy(busy => {
        const rest = [...busy]
        for (const key of keys) rest.splice(rest.indexOf(key), 1)
        return rest
      })
    }
  }
  const ready = status?.repos.filter(canUpdate) ?? []
  return { shown: !!desktop, status, error, busy, failures, refresh, act, ready,
    behind: status?.repos.filter(repo => repo.behind).length ?? 0 }
}
type Repos = ReturnType<typeof useRepos>

export function RepoActions({ repos }: { repos: Repos }) {
  const { status, busy, act, ready } = repos
  const checking = busy.includes('check') || status?.checking
  return <>
    <button className="btn" disabled={!status || checking || busy.includes('update')} onClick={() => act('check')}>
      {checking ? 'Checking…' : 'Check now'}</button>
    <button className="btn primary" disabled={!ready.length || checking || busy.includes('update')}
      title="Adds the new commits to clones with no changes of their own. The others are left as they are."
      onClick={() => act('update', ready.map(repo => repo.path))}>
      <ArrowDownToLine size={17} />{busy.includes('update') ? 'Updating…' : ready.length ? `Update all (${ready.length})` : 'Update all'}</button>
  </>
}

const groupIcons = {
  Behind: <ArrowDownToLine className="orange" />, 'Unfinished work': <PencilLine className="blue" />,
  'Not checked': <CircleQuestionMark className="gray" />, 'Up to date': <CircleCheck className="done-icon" />,
}

export function ReposPage({ repos, tasks }: { repos: Repos; tasks: Task[] }) {
  const { status, error, busy, failures, act, refresh } = repos
  const [folders, setFolders] = useState(false)
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  if (!status) return <div className="empty"><FolderGit2 size={30} /><h2>{error || 'Reading your repos…'}</h2>
    {error && <button className="btn" onClick={refresh}>Try again</button>}</div>
  const now = Date.now()
  const missing = missingRepos(tasks, status.repos)
  const groups = repoGroups.map(group => ({ group, repos: status.repos.filter(repo => describeRepo(repo, now).group === group) }))
  return <div className="list-view repos-page">
    <p className="repos-from"><span>{status.repos.length === 1 ? '1 repo' : status.repos.length + ' repos'} on this computer,
      in {status.folders.join(' and ')}</span>
      <button className="text-btn" onClick={() => setFolders(true)}><FolderCog size={15} />Folders</button></p>
    {!status.repos.length && !missing.length && <div className="empty"><FolderGit2 size={30} /><h2>No repos in {status.folders.join(' or ')}</h2>
      <button className="btn" onClick={() => setFolders(true)}>Choose folders</button></div>}
    {groups.slice(0, 1).map(section)}
    {missing.length > 0 && <section aria-label="Not on this computer">
      <Heading icon={<CloudDownload className="purple" />} label="Not on this computer" count={missing.length} />
      {missing.map(({ id, tasks }) => {
        const cloning = busy.includes('clone:' + id)
        return <div className="list-row repo-row" key={id}>
          <Name id={id} detail={id} />
          <span className="repo-branch" />
          <State text={tasks === 1 ? '1 unfinished task' : tasks + ' unfinished tasks'} failure={failures[id]} />
          {id.includes('/') ? <button className="btn" disabled={cloning} aria-label={'Clone ' + last(id)}
            title={'Clone into ' + status.folders[0]} onClick={() => act('clone', id)}>{cloning ? 'Cloning…' : 'Clone'}</button>
            : <span title="Tasks list only its folder name, so there is no address to clone from.">No address</span>}
        </div>
      })}
    </section>}
    {groups.slice(1).map(section)}
    {folders && <Folders repos={repos} status={status} close={() => setFolders(false)} />}
  </div>

  function section({ group, repos }: { group: typeof repoGroups[number]; repos: LocalRepo[] }) {
    return repos.length > 0 && <section key={group} aria-label={group}>
      <Heading icon={groupIcons[group]} label={group} count={repos.length} />
      {repos.map(repo => {
        const { text } = describeRepo(repo, now)
        const updating = busy.includes('update:' + repo.path)
        return <div className="list-row repo-row" key={repo.path}>
          <Name id={repo.id} detail={repo.path} />
          <span className="repo-branch trim" title={repo.branch}>{repo.branch}</span>
          <State text={text} failure={failures[repo.path]} files={repo.files} more={repo.changes - repo.files.length}
            checked={group === 'Not checked' || !repo.fetched ? undefined : 'Checked ' + ago(repo.fetched, now)} />
          {canUpdate(repo) ? <button className="btn" disabled={updating} aria-label={'Update ' + last(repo.id)}
            onClick={() => act('update', [repo.path])}>{updating ? 'Updating…' : 'Update'}</button>
            : <button className="icon-btn" aria-label={`Open ${last(repo.id)}'s folder`} title="Open its folder"
              onClick={() => act('open', repo.path)}><FolderOpen size={17} /></button>}
        </div>
      })}
    </section>
  }
}

function Heading({ icon, label, count }: { icon: React.ReactNode; label: string; count: number }) {
  return <div className="column-head"><h2>{icon}{label}<span className="count">{count}</span></h2></div>
}
function Name({ id, detail }: { id: string; detail: string }) {
  return <span className="repo-name" title={id === detail ? id : `${id}\n${detail}`}><strong className="trim">{last(id)}</strong>
    <small className="trim">{detail}</small></span>
}
function State({ text, failure, checked, files = [], more = 0 }: { text: string; failure?: string; checked?: string; files?: string[]; more?: number }) {
  return <span className="repo-state" title={files.length ? [...files, more > 0 && `and ${more} more`].filter(Boolean).join('\n') : undefined}>
    <span>{text}</span>{failure && failure !== text && <small className="danger" role="alert">{failure}</small>}
    {checked && <small>{checked}</small>}</span>
}

function Folders({ repos, status, close }: { repos: Repos; status: RepoStatus; close: () => void }) {
  const { act, busy } = repos
  const waiting = busy.some(key => key.startsWith('add-folder') || key.startsWith('remove-folder'))
  return <Modal title="Repo folders" close={close} className="small-dialog">
    <div className="dialog-body">
      <div className="field">
        Duskboard looks for repos in
        <ul className="repo-folders">{status.folders.map(folder => <li key={folder}><span title={folder}>{folder}</span>
          {!status.fixed && status.folders.length > 1 && <button type="button" className="icon-btn" disabled={waiting}
            aria-label={'Stop looking in ' + folder} title="Stop looking here" onClick={() => act('remove-folder', folder)}><X size={16} /></button>}
        </li>)}</ul>
        {status.fixed ? <p>DUSKBOARD_REPOS sets these folders on this computer.</p> : <>
          <div className="row"><button type="button" className="btn" disabled={waiting} onClick={() => act('add-folder')}>
            <FolderPlus size={16} />Add a folder</button></div>
          <p>Planning files and AI assistants use these folders too.{status.folders.length > 1 && ` New clones go in ${status.folders[0]}.`}</p></>}
      </div>
      <div className="ai-sync">
        <label><input type="checkbox" checked={status.background} disabled={busy.includes('background')}
          onChange={e => act('background', e.target.checked)} />Check for new commits every hour</label>
        <p>While Duskboard is open. A check changes no files and no branches.</p>
      </div>
    </div>
    <footer className="dialog-actions"><button type="button" className="btn end" onClick={close}>Done</button></footer>
  </Modal>
}
