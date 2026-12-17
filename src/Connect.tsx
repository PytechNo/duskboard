import { useState, type ReactElement } from 'react'
import { ArrowRight } from 'lucide-react'

// The page an AI app sends the person to when it connects to the board's /mcp endpoint (server/oauth.js). They sign in
// as usual, then allow or cancel. The server checks the request again when they answer, and says where to go next.
type Request = { client: string; redirect: string; account?: string; workspace?: string; workspaces?: { id: string; name: string }[] }
type SignedOut = { setup?: boolean; hosted?: boolean; emailEnabled?: boolean }

async function call(route: string, body: object) {
  const response = await fetch('/api/oauth/' + route, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body) }).catch(() => undefined)
  const value = await response?.json().catch(() => ({})) ?? {}
  if (!response?.ok) throw Object.assign(new Error(value.error ?? "Can't reach the server. Try again."), { status: response?.status, value })
  return value
}

export async function openConsent(signIn: (signedOut: SignedOut) => ReactElement) {
  try {
    return <Consent request={await call('request', { query: location.search })} />
  } catch (error) {
    const { status, value, message } = error as Error & { status?: number; value: SignedOut }
    if (status === 401) return signIn(value)
    return <main className="sign-in"><div className="dialog small-dialog">
      <header className="dialog-head"><h1>Can't connect this app</h1></header>
      <div className="dialog-body"><p role="alert">{message}</p></div>
    </div></main>
  }
}

function Consent({ request }: { request: Request }) {
  const [workspace, setWorkspace] = useState(request.workspace)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function answer(allow: boolean) {
    setBusy(true)
    setError('')
    try {
      const { redirect } = await call(allow ? 'approve' : 'deny', { query: location.search, workspace })
      location.assign(redirect)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const several = (request.workspaces?.length ?? 0) > 1
  return <main className="sign-in">
    <form className="dialog small-dialog" onSubmit={e => { e.preventDefault(); void answer(true) }}>
      <header className="dialog-head"><h1>Connect {request.client} to Duskboard?</h1></header>
      <div className="dialog-body">
        <p>{request.client} will be able to read, create, change and delete tasks and projects on {several ? 'the workspace you choose' : 'your board'}, as you can.</p>
        {several && <label className="field">Workspace
          <select className="field-btn" value={workspace} disabled={busy} onChange={e => setWorkspace(e.target.value)}>
            {request.workspaces!.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>}
        <p>Signed in as {request.account}. After you answer, you go back to {request.redirect}. Changing your password disconnects every app.</p>
        {error && <p className="danger" role="alert">{error}</p>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="text-btn" disabled={busy} onClick={() => void answer(false)}>Cancel</button>
        <button className="btn primary end" disabled={busy} autoFocus>Allow<ArrowRight size={16} /></button>
      </footer>
    </form>
  </main>
}
