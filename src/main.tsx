import { StrictMode, useLayoutEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { blankPlan, type Plan } from './model'
import { Workspace } from './Workspace'
import './styles.css'
import { Landing } from './Landing'
import { server } from './ui'
import { HostedContext, HostedSignIn, openLink } from './Hosted'
import { openConsent } from './Connect'

// The server is the board only: no landing page or demo. So is the desktop app, which only shows a server's pages (start).
const inAppRoute = () => server || location.hash === '#app'

const messages: Record<number, string> = {
  400: 'Choose a name, and a password of at least 12 characters.', 401: 'Wrong name or password.', 403: 'Wrong setup code.',
  409: 'There is an account already. Reload to sign in.', 429: 'Too many tries for this name. Wait 15 minutes.',
}

// A new server has no account: the first one is made here, with the setup code from the server's log.
function SignIn({ setup }: { setup?: boolean }) {
  const [error, setError] = useState('')
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget))
    const response = await fetch(setup ? '/api/setup' : '/api/login', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) }).catch(() => undefined)
    if (response?.ok) location.reload()
    else setError(messages[response?.status ?? 0] ?? "Can't reach the server. Try again.")
  }
  return <main className="sign-in">
    <form className="dialog small-dialog" onSubmit={submit}>
      <header className="dialog-head"><h1>{setup ? 'Create the first account' : 'Sign in to Duskboard'}</h1></header>
      <div className="dialog-body">
        {setup && <p>Duskboard has no account yet. The setup code is in the server's log, for example <code>docker compose logs duskboard</code>.</p>}
        <label className="field">Name<input name="name" required maxLength={60} autoComplete="username" autoFocus /></label>
        <label className="field">Password<input name="password" type="password" required minLength={setup ? 12 : undefined}
          autoComplete={setup ? 'new-password' : 'current-password'} /></label>
        {setup && <label className="field">Setup code<input name="code" required autoComplete="off" /></label>}
        {error && <div className="danger" role="alert">{error}</div>}
      </div>
      <footer className="dialog-actions"><button className="btn primary end">{setup ? 'Create account' : 'Sign in'}</button></footer>
    </form>
  </main>
}

function Home({ startingPlan, version }: { startingPlan: Plan; version?: number }) {
  const [inApp, setInApp] = useState(inAppRoute)
  useLayoutEffect(() => {
    const route = () => setInApp(inAppRoute())
    window.addEventListener('hashchange', route)
    return () => window.removeEventListener('hashchange', route)
  }, [])
  useLayoutEffect(() => {
    document.title = inApp ? 'Duskboard' : 'Duskboard — One task board across every repo'
    if (inApp) window.scrollTo(0, 0)
    else if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
  }, [inApp])
  return inApp ? <Workspace startingPlan={startingPlan} version={version} /> : <Landing />
}

async function start() {
  const root = createRoot(document.getElementById('root')!)
  if (server) {
    document.title = 'Duskboard'
    // An AI app asking to connect: sign in if needed, then allow or cancel.
    if (location.pathname === '/oauth/authorize') {
      root.render(await openConsent(({ setup, hosted, emailEnabled }) =>
        hosted ? <HostedSignIn emailEnabled={!!emailEnabled} /> : <SignIn setup={setup} />))
      return
    }
    // The board only comes from the server, after signing in.
    const response = await fetch('/api/plan').catch(() => undefined)
    const token = location.hash.match(/^#link=([\w-]+)$/)?.[1]
    if (token) {
      root.render(await openLink(token))
      return
    }
    if (response?.ok) {
      const { plan, version, hosted } = await response.json()
      root.render(<StrictMode><HostedContext.Provider value={hosted}><Home startingPlan={plan} version={version} /></HostedContext.Provider></StrictMode>)
    } else if (response?.status === 401) {
      const { setup, hosted, emailEnabled } = await response.json().catch(() => ({}))
      root.render(hosted ? <HostedSignIn emailEnabled={emailEnabled} /> : <SignIn setup={setup} />)
    }
    else root.render(<main className="sign-in">Can't reach the server. Reload to try again.</main>)
    return
  }
  // In the desktop app, a page without the server mark is a website, such as the landing page at an address the board
  // has moved away from. A board kept in this window instead would reach no other device, so the app follows the move.
  if (window.duskboard) {
    root.render(<main className="sign-in">This address shows Duskboard's website, not your board. Restart Duskboard to follow
      your board to its new address.</main>)
    return
  }
  // The sample plan (src/seed.ts) is only in the seeded offline build, never in the shareable one.
  const plan = import.meta.env.MODE === 'seeded' ? (await import('./seed')).initialPlan : blankPlan
  root.render(<StrictMode><Home startingPlan={plan} /></StrictMode>)
}
void start()
