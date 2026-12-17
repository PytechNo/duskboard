import { createContext, useContext, useState, type FormEvent } from 'react'
import { ArrowRight, CheckCircle2, Download, Mail } from 'lucide-react'

export type Hosted = {
  id: string; name: string; owner: boolean; plan: 'team' | 'personal'; status: string; readOnly: boolean
  trialEnd: number; members: number; billing: boolean; subscribed: boolean; emailEnabled: boolean
  workspaces: { id: string; name: string; plan: string; owner: number }[]
}
export const HostedContext = createContext<Hosted | undefined>(undefined)
export const workspaceHeaders = (hosted?: Hosted): Record<string, string> => hosted ? { 'x-duskboard-workspace': hosted.id } : {}

async function post(route: string, body: object, hosted?: Hosted) {
  const response = await fetch('/api/' + route, { method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...workspaceHeaders(hosted) } })
  if (!response.ok) throw new Error((await response.json()).error ?? 'Please try again.')
  return response
}

type Link = { kind: 'invite' | 'signup' | 'reset'; existing: boolean; email: string }
type Mode = 'login' | 'signup' | 'forgot' | 'activate'
export async function openLink(token: string) {
  const details: Link | undefined = await post('link', { token }).then(r => r.json()).catch(() => undefined)
  return <HostedSignIn link={details} token={token} emailEnabled />
}

export function HostedSignIn({ emailEnabled, link, token }: { emailEnabled: boolean; link?: Link; token?: string }) {
  // The site's trial buttons link to #signup; without email delivery there's no sign-up, so it opens sign-in.
  const [mode, setMode] = useState<Mode>(link ? 'activate' : emailEnabled && location.hash === '#signup' ? 'signup' : 'login')
  const [error, setError] = useState(token && !link ? 'This link is invalid or has expired.' : '')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const activating = mode === 'activate'
  const newPassword = activating && (!link?.existing || link.kind === 'reset')
  const action = mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Email me a sign-up link' : mode === 'forgot' ?
    'Send reset link' : link?.kind === 'invite' ? 'Join team' : link?.kind === 'reset' ? 'Reset password' : 'Create account'
  function change(next: Mode) {
    setMode(next)
    setError('')
    setSent(false)
    history.replaceState(null, '', location.pathname + location.search)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await post(mode, { ...Object.fromEntries(new FormData(event.currentTarget)), ...(activating && { token }) })
      // Signing in for an AI app's request (src/Connect.tsx) comes back to it.
      if ((mode === 'login' || activating) && location.pathname === '/oauth/authorize') location.reload()
      else if (mode === 'login' || activating) location.replace('/')
      else setSent(true)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <main className="sign-in hosted-sign-in">
    <form className="dialog small-dialog" onSubmit={submit}>
      <header className="dialog-head"><h1>{sent ? 'Check your inbox' : mode === 'login' ? 'Sign in to Duskboard' :
        mode === 'signup' ? 'Try Duskboard for 7 days' : mode === 'forgot' ? 'Forgot your password?' : action}</h1></header>
      <div className="dialog-body">
        {sent ? <><Mail className="selected" /><p role="status">{mode === 'forgot'
          ? 'If there’s an account for that email, a reset link is on its way.'
          : 'Follow the link in your email to finish setting up your account.'} The link expires in 30 minutes.</p></> : <>
          {mode === 'signup' && <p>Start with a Personal workspace. No credit card required.</p>}
          {activating ? <p>{link?.email}</p> : <label className="field">Email
            <input name="email" type="email" autoComplete="username" required autoFocus maxLength={254} /></label>}
          {activating && !link?.existing && <label className="field">Name<input name="name" autoComplete="name" required maxLength={60} /></label>}
          {(mode === 'login' || activating) && <label className="field">{newPassword ? 'New password (at least 12 characters)' : 'Password'}
            <input type="password" name="password" required minLength={newPassword ? 12 : undefined}
              autoComplete={newPassword ? 'new-password' : 'current-password'} /></label>}
          {mode === 'login' && emailEnabled && <button type="button" className="text-btn end" onClick={() => change('forgot')}>Forgot password?</button>}
          {error && <p className="danger" role="alert">{error}</p>}
        </>}
      </div>
      <footer className="dialog-actions">
        {mode === 'login' ? emailEnabled && <button type="button" className="text-btn" onClick={() => change('signup')}>Start free trial</button>
          : <button type="button" className="text-btn" onClick={() => change('login')}>Back to sign in</button>}
        {!sent && <button className="btn primary end" disabled={busy}>{action}<ArrowRight size={16} /></button>}
      </footer>
    </form>
  </main>
}

export function WorkspaceSettings() {
  const hosted = useContext(HostedContext)
  const [input, setInput] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [exporting, setExporting] = useState(false)
  if (!hosted) return null
  const team = hosted.plan === 'team'
  const canInvite = hosted.owner && team && !hosted.readOnly && hosted.members < 10 && hosted.emailEnabled
  const canCreate = !hosted.workspaces.some(w => w.plan === 'team' && w.owner)
  const complimentary = hosted.status === 'complimentary'
  async function run(action: string, data: object) {
    setBusy(true)
    setError('')
    setSent(false)
    try {
      const response = await post(action, data, hosted)
      if (action === 'billing') location.assign((await response.json()).url)
      else if (action === 'invite') { setSent(true); setInput('') }
      else if (action === 'export') {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(await response.blob())
        a.download = 'duskboard.db'
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 3000)
        setPassword('')
        setExporting(false)
      } else location.reload()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="field hosted-settings">
    <label className="field">Workspace
      <select className="field-btn" value={hosted.id} disabled={busy || hosted.workspaces.length === 1}
        onChange={e => run('switch', { workspace: e.target.value })}>
        {hosted.workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </label>
    <p>{team ? `Team · ${hosted.members} of 10 members` : 'Personal'} · {hosted.owner ? 'Owner' : 'Member'}<br />
      {complimentary ? 'Complimentary access · No expiry' : hosted.status === 'trial' ?
        hosted.readOnly ? 'Trial ended' : 'Free trial ends ' + new Date(hosted.trialEnd).toLocaleDateString() :
        'Subscription ' + hosted.status.replaceAll('_', ' ')}</p>
    {hosted.owner && !complimentary && (hosted.billing ?
      window.duskboard ? <p>Open Duskboard in a browser to manage billing.</p> :
      <button className="btn" type="button" disabled={busy} onClick={() => run('billing', {})}>
        {hosted.subscribed && hosted.status !== 'canceled' ? 'Manage subscription' : 'Subscribe to ' + (team ? 'Team' : 'Personal')}</button> :
      <p>Billing is not available yet.</p>)}
    {hosted.owner && team && !hosted.emailEnabled && <p>Invitations will be available when email delivery is configured.</p>}
    {(canInvite || canCreate) && <div className="row">
      <input aria-label={canInvite ? 'Invite by email' : 'Team name'} placeholder={canInvite ? 'Email address' : 'New team name'}
        value={input} onChange={e => { setInput(e.target.value); setSent(false) }} />
      <button type="button" className="btn" disabled={!input.trim() || busy}
        onClick={() => canInvite ? run('invite', { email: input }) : run('team', { name: input })}>{canInvite ? 'Invite' : 'Create team'}</button>
    </div>}
    {sent && <span role="status"><CheckCircle2 size={14} /> Invitation sent</span>}
    {hosted.owner && (exporting ? <>
      <p>Includes the board, your sign-in and this workspace’s AI tokens. Other members need a new local password.</p>
      <div className="row"><input type="password" autoComplete="current-password" placeholder="Confirm password" aria-label="Confirm password"
        value={password} onChange={e => setPassword(e.target.value)} />
        <button type="button" className="btn" disabled={busy || !password} onClick={() => run('export', { password })}>Download</button></div>
    </> : <button className="text-btn" type="button" onClick={() => setExporting(true)}><Download size={14} />Download self-hosted database</button>)}
    {error && <span className="danger" role="alert">{error}</span>}
  </div>
}
