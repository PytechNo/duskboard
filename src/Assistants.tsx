import { useContext, useEffect, useState } from 'react'
import { Bot, Braces, Check, Copy, Globe, Monitor, Terminal } from 'lucide-react'
import { HostedContext, workspaceHeaders } from './Hosted'
import { aiConnected, Modal, type AIConnection, type AssistantId, type AssistantStatus } from './ui'

const clients = [
  { id: 'codex', name: 'Codex', icon: Terminal, hint: 'Desktop, CLI and IDE' },
  { id: 'code', name: 'Claude Code', icon: Braces, hint: 'Desktop Code tab, CLI and IDE' },
  { id: 'desktop', name: 'Claude Desktop', icon: Monitor, hint: 'Use local for private boards' },
] as const
const labels = {
  local: 'Local setup saved', missing: 'Open the app once to set it up',
  custom: 'Custom setup · manage in the app', invalid: 'Check the app’s settings file',
}

export function Assistants() {
  const [open, setOpen] = useState(false)
  const [legacy, setLegacy] = useState<{ result?: AIConnection } | 'error'>()
  const hosted = useContext(HostedContext)
  const desktop = window.duskboard
  async function post(route: string, body = {}) {
    const r = await fetch('/api/token' + route, { method: 'POST', headers: {
      'content-type': 'application/json', ...workspaceHeaders(hosted) }, body: JSON.stringify(body) })
    if (!r.ok) throw new Error('Could not connect to the board.')
    return r.json()
  }
  const token = async () => (await post('')).token as string

  // A new server page can run inside an older desktop app until the next update.
  if (desktop && !desktop.aiStatus) return <div className="field">
    AI assistants
    <p>{legacy && legacy !== 'error' ? aiConnected(legacy.result)
      : 'Let Claude and other AI assistants on this computer read and change the board.'}</p>
    <div className="row"><button type="button" className="btn" onClick={() =>
      token().then(value => desktop.connectAI(value)).then(result => setLegacy({ result }), () => setLegacy('error'))}>
      <Bot size={16} />Connect AI assistants</button></div>
    {legacy === 'error' && <div className="danger" role="alert">Couldn't connect. Try again.</div>}
  </div>

  return <div className="field">
    AI assistants
    <div className="row"><button type="button" className="btn" onClick={() => setOpen(true)}>
      <Bot size={16} />{desktop ? 'Manage AI assistants' : 'Set up a web connector'}</button></div>
    {open && <Connections close={() => setOpen(false)} token={token}
      current={async id => (await post('/status', { id })).current} />}
  </div>
}

function Connections({ close, token, current }: {
  close: () => void; token: () => Promise<string>; current: (id: string) => Promise<boolean>
}) {
  const desktop = window.duskboard
  const [status, setStatus] = useState<AssistantStatus>()
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  useEffect(() => {
    let active = true
    desktop?.aiStatus?.().then(async value => {
      const stale = !!value.tokenId && !await current(value.tokenId)
      if (active) { setStatus(value); setStale(stale) }
    }).catch(() => { if (active) setError('Could not read local settings. Reopen this panel to try again.') })
    return () => { active = false }
  }, [])

  async function change(id: AssistantId | 'other' | 'cloud' | 'background', enable: boolean) {
    if (!desktop?.aiUpdate || !status || busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const fresh = id !== 'background' && enable && (!status.tokenId || stale) ? await token() : undefined
      const result = await desktop.aiUpdate(id, enable, fresh)
      setStatus(result)
      if (fresh || !result.tokenId) setStale(false)
      setMessage(id === 'cloud' ? 'Local Claude setup removed. Restart Claude to apply this change.'
        : id === 'background' ? enable ? 'Duskboard will stay in the tray.' : 'Closing the window will quit Duskboard.'
        : id === 'other' ? enable ? 'Local access saved for this board.' : 'Token removed from this computer.'
        : id === 'codex' ? 'Restart Codex to apply this change.'
        : id === 'code' ? 'Start a new Code session. Restart Claude Desktop if it’s open.' : 'Restart Claude Desktop to apply this change.')
    } catch {
      setError('Could not save the setup. Check the app’s settings and your board sign-in, then try again.')
    } finally { setBusy(false) }
  }

  async function copy(value: string) {
    setCopied('')
    try { await navigator.clipboard.writeText(value); setCopied(value) }
    catch { setError('Clipboard unavailable. Select the text and copy it manually.') }
  }
  const url = status?.url ?? new URL('/mcp', location.origin).href
  const localClaude = status && (status.apps.code === 'local' || status.apps.desktop === 'local' || status.filter === 'local')
  const access = !!status?.tokenId && !stale
  const ownClaude = status && [status.apps.code, status.apps.desktop].every(state => state !== 'custom' && state !== 'invalid')
  const manual = status && JSON.stringify({ mcpServers: { duskboard: status.launch } }, null, 2)
  function snippet(value: string, label: string) {
    return <div className="ai-copy"><code>{value}</code>
      <button type="button" className="icon-btn" title={label} aria-label={copied === value ? 'Copied' : label}
        onClick={() => copy(value)}>{copied === value ? <Check size={16} /> : <Copy size={16} />}</button>
    </div>
  }

  return <Modal title="AI assistants" close={close} className="ai-dialog">
    <div className="dialog-body">
      {desktop && !status && !error && <p role="status">Checking local settings…</p>}
      {status && <section>
        <h3>On this computer</h3>
        <p>Local assistants share access to read and change this board. They can find your repositories and sync planning files.</p>
        {stale && <div className="ai-notice">The saved token is no longer valid for this account or workspace.
          Using this board switches all local assistants to it.{' '}
          <button type="button" className="text-btn" disabled={busy} onClick={() => change('other', true)}>Use this board</button>
        </div>}
        <div className="ai-apps">{clients.map(({ id, name, icon: Icon, hint }) => {
          const state = status.apps[id]
          const local = state === 'local'
          const canFilter = local && access && id === 'code' && status.filter === 'off'
          const detail = state === 'available' ? hint : local && !access ? 'Local setup needs a token'
            : local && id === 'code' && ['local', 'custom'].includes(status.filter) ? 'Local · duplicate web tools hidden'
            : labels[state]
          return <div className="ai-app" key={id}>
            <Icon size={18} />
            <div><strong>{name}</strong><small className={local && access ? 'selected' : ''}>{detail}</small>
              {canFilter && <button type="button" className="text-btn" disabled={busy || stale}
                onClick={() => change('code', true)}>Hide duplicate web tools</button>}
            </div>
            {(local || state === 'available') && <button type="button" className="btn" aria-label={local ? 'Remove ' + name : 'Connect ' + name}
              disabled={busy || (!local && (stale || id === 'code' && status.filter === 'invalid'))}
              onClick={() => change(id, !local)}>{local ? 'Remove' : id === 'desktop' ? 'Use local' : 'Connect'}</button>}
          </div>
        })}</div>
        {status.filter === 'invalid' && <p className="danger">Check Claude Code’s settings.json before changing its setup.</p>}
        {status.userFilter && <p>Your own settings also restrict Duskboard web access in Claude Code. Removing the local setup keeps your rules.</p>}
        {['available', 'local'].includes(status.apps.code) && <p>Connecting Claude Code hides web tools for all Duskboard boards in Code on this computer. Both servers may still appear. Removing the local setup clears the filters Duskboard added.</p>}
        <details><summary>Other local apps and shared token</summary>
          <p>For apps that accept MCP server JSON, use this configuration. The token stays in Duskboard’s settings.</p>
          {manual && snippet(manual, 'Copy local configuration')}
          {access && <p>Removing the token stops all local assistants that use this computer’s saved connection.</p>}
          <button type="button" className="text-btn" disabled={busy || stale} onClick={() => change('other', !access)}>
            {access ? 'Remove shared token' : 'Save shared token'}</button>
        </details>
        {!status.tokenId && Object.values(status.apps).includes('local') &&
          <button type="button" className="text-btn" disabled={busy} onClick={() => change('other', true)}>Restore local access</button>}
      </section>}
      <section>
        <h3><Globe size={16} />Web and mobile</h3>
        <p>{url.startsWith('https://')
          ? 'In Claude, add a custom web connector, paste this URL and sign in. This also covers Desktop Chat. Claude must be able to reach your board.'
          : 'Claude’s web connector needs a public HTTPS address. Use a local connection for a private board. Other MCP clients can use this URL on your network.'}</p>
        {snippet(url, 'Copy connector URL')}
        {status?.apps.desktop === 'local' && <p>Using the web connector for Desktop Chat? Remove just Claude Desktop above to keep Claude Code’s local repo features.</p>}
        {localClaude && ownClaude && <details>
          <summary>Switch both Claude apps to web only</summary>
          <p>First check that the web connector works. This removes local setup for both Claude apps, including automatic repo selection and immediate file sync.</p>
          <button type="button" className="text-btn" disabled={busy} onClick={() => change('cloud', false)}>Use only the web connector for Claude</button>
        </details>}
      </section>
      {status && <section className="ai-sync">
        <label><input type="checkbox" checked={status.background} disabled={busy}
          onChange={e => change('background', e.target.checked)} />Sync planning files when the window is closed</label>
        <p>While signed in, Duskboard checks your repos every 10 seconds. Quit from the tray to stop syncing.</p>
      </section>}
    </div>
    <footer className="dialog-actions">
      {error ? <span role="alert" className="danger">{error}</span> : <span role="status">{message}</span>}
      <button type="button" className="btn end" onClick={close}>Done</button>
    </footer>
  </Modal>
}
