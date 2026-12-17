// Per-user MCP configuration. Only edit entries that match Duskboard's own launch command.
// The account connector lives in Claude, outside these files.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { parse, stringify } from 'smol-toml'
import { webToolPrefix } from '../server/tools.js'

// Desktop passes the account connector in-process under a generated server ID.
// Match its web-only tool names, never the local server or generic names such as list_tasks.
const webTools = `mcp__*__${webToolPrefix}*`

export function assistantFiles(env = process.env, home = os.homedir(), platform = process.platform) {
  const support = platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : env.APPDATA || path.join(home, '.config')
  return {
    codex: path.join(env.CODEX_HOME || path.join(home, '.codex'), 'config.toml'),
    code: path.join(env.CLAUDE_CONFIG_DIR || home, '.claude.json'),
    settings: path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json'),
    desktop: path.join(support, 'Claude', 'claude_desktop_config.json'),
  }
}

function read(file) {
  try { return readFileSync(file, 'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e }
}

function replace(file, before, after, privateFile = false) {
  if (before === after) return
  if (read(file) !== before) throw new Error('Settings changed. Try again.')
  if (after === undefined) return rmSync(file)
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.duskboard'
  try {
    const mode = privateFile ? 0o600 : statSync(file, { throwIfNoEntry: false })?.mode ?? 0o600
    writeFileSync(temp, after, { flag: 'wx', mode })
    renameSync(temp, file)
  } finally { rmSync(temp, { force: true }) }
}

// Plan every edit first. If a file is busy, roll back earlier writes unless someone else has changed them.
function commit(edits) {
  const done = []
  try {
    for (const edit of edits) {
      replace(...edit)
      done.push(edit)
    }
  } catch (error) {
    for (const [file, before, after, privateFile] of done.reverse()) {
      try { replace(file, after, before, privateFile) } catch (e) { console.error('Could not restore', file, e.message) }
    }
    throw error
  }
}

const object = value => value && typeof value === 'object' && !Array.isArray(value)
function json(text) {
  const value = text === undefined ? {} : JSON.parse(text)
  if (!object(value)) throw new Error('Expected a JSON object.')
  return value
}
const format = value => JSON.stringify(value, null, 2)
const clients = ['codex', 'code', 'desktop']

// Keep unrelated TOML (including comments, multiline values, and project trust) byte-for-byte.
// Only remove our generated table. Re-parse both additions and removals before committing.
function codexText(text, config, entry, enable) {
  const section = stringify({ mcp_servers: { duskboard: entry } }).trimEnd()
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const block = section.replaceAll('\n', eol) + eol
  let next
  if (enable) {
    next = text + (text && !text.endsWith('\n') ? eol : '') + block
    config.mcp_servers ??= Object.create(null)
    config.mcp_servers.duskboard = entry
  } else {
    const start = text.lastIndexOf(block)
    if (start < 0 || (start && text[start - 1] !== '\n')) throw new Error('Custom Codex configuration.')
    next = text.slice(0, start) + text.slice(start + block.length)
    delete config.mcp_servers.duskboard
    if (!Object.keys(config.mcp_servers).length && !parse(next).mcp_servers) delete config.mcp_servers
  }
  if (!same(parse(next), config)) throw new Error('Could not preserve Codex settings.')
  return next
}

export function assistants({ files, mcp, connection, address }) {
  const url = new URL('/mcp', address).href
  const { command, args, env } = mcp
  const launch = { command, args, ...(Object.keys(env).length && { env }) }
  const current = read(connection)
  const saved = json(current)
  const hasToken = saved.server === address && typeof saved.token === 'string' && !!saved.token

  // Earlier versions stored just the URL they added. Never claim an existing user rule.
  const owned = saved.claudeFilters ?? (saved.claudeFilter ? { url: saved.claudeFilter, createdServers: true } : {})

  function client(id) {
    const file = files[id]
    const text = read(file)
    const codex = id === 'codex'
    const config = codex ? parse(text ?? '') : json(text)
    const key = codex ? 'mcp_servers' : 'mcpServers'
    const servers = config[key] === undefined ? {} : config[key]
    if (!object(servers)) throw new Error('Invalid server list.')
    // TOML tables have null prototypes. Compare them in the parser's own representation.
    const entry = codex ? parse(stringify({ server: launch })).server
      : id === 'code' ? { type: 'stdio', command, args, env } : launch
    const localCommand = item => item?.command === command && same(item.args, args)
    const other = Object.entries(servers).some(([name, item]) => name !== 'duskboard' &&
      (item?.url === url || localCommand(item)))
    const status = same(servers.duskboard, entry) ? 'local'
      : other || Object.hasOwn(servers, 'duskboard') ? 'custom'
      : text !== undefined || (id !== 'code' && existsSync(path.dirname(file))) ? 'available' : 'missing'
    function edit(enable) {
      if (enable === (status === 'local')) return
      if (status !== 'available' && status !== 'local') throw new Error('Cannot replace a custom or missing app.')
      if (codex) return [file, text, codexText(text ?? '', config, entry, enable)]
      if (enable) servers.duskboard = entry
      else delete servers.duskboard
      config[key] = servers
      return [file, text, format(config)]
    }
    return { status, edit, registered: localCommand(servers.duskboard) }
  }

  function filters() {
    const text = read(files.settings)
    const config = json(text)
    const servers = config.deniedMcpServers === undefined ? [] : config.deniedMcpServers
    const permissions = config.permissions === undefined ? {} : config.permissions
    const deny = permissions?.deny === undefined ? [] : permissions.deny
    if (!Array.isArray(servers) || !object(permissions) || !Array.isArray(deny))
      throw new Error('Invalid Claude Code permissions.')
    const serverIndex = serverUrl => servers.findIndex(item => same(item, { serverUrl }))
    const hasUrl = serverIndex(url) >= 0
    const hasTools = deny.includes(webTools)
    const custom = (hasUrl && owned.url !== url) || (hasTools && !owned.tools)

    function edit(enable) {
      if (owned.url && (!enable || owned.url !== url)) {
        const index = serverIndex(owned.url)
        if (index >= 0) servers.splice(index, 1)
        if (!servers.length && owned.createdServers) delete config.deniedMcpServers
        delete owned.url
        delete owned.createdServers
      }
      if (enable && !hasUrl) {
        owned.url = url
        owned.createdServers = config.deniedMcpServers === undefined
        servers.push({ serverUrl: url })
        config.deniedMcpServers = servers
      }

      if (enable && !hasTools) {
        owned.tools = true
        owned.createdPermissions = config.permissions === undefined
        owned.createdDeny = permissions.deny === undefined
        deny.push(webTools)
        permissions.deny = deny
        config.permissions = permissions
      } else if (!enable && owned.tools) {
        if (hasTools) deny.splice(deny.indexOf(webTools), 1)
        if (!deny.length && owned.createdDeny) delete permissions.deny
        if (!Object.keys(permissions).length && owned.createdPermissions) delete config.permissions
      }
      delete saved.claudeFilter
      if (enable && (owned.url || owned.tools)) saved.claudeFilters = owned
      else delete saved.claudeFilters
      if (!same(json(text), config)) return [files.settings, text, format(config)]
    }
    return { filtered: hasUrl && hasTools, custom, edit }
  }

  function clientStatus(id) {
    try { return client(id).status } catch { return 'invalid' }
  }

  function status() {
    const apps = Object.fromEntries(clients.map(id => [id, clientStatus(id)]))
    let filter, userFilter = false
    try {
      const rules = filters()
      userFilter = rules.custom
      filter = rules.filtered ? userFilter ? 'custom' : 'local' : 'off'
    } catch { filter = 'invalid' }
    const tokenId = hasToken ? createHash('sha256').update(saved.token).digest('hex') : undefined
    return { apps, filter, userFilter, tokenId, url, launch }
  }

  function write(edits) {
    if (!same(json(current), saved)) edits.push([connection, current, format(saved), true])
    commit(edits.filter(Boolean))
  }

  // A user may also run "claude mcp remove" outside Duskboard. Check at startup and on
  // changes to Claude's config. Do not edit a malformed file, or reinstate manually removed rules.
  function reconcile() {
    if (!owned.url && !owned.tools) return
    const code = client('code')
    if (!saved.token || !code.registered) write([filters().edit(false)])
    else if (saved.claudeFilter && hasToken && code.status === 'local') write([filters().edit(true)])
  }

  function update(id, enable, token) {
    if (![...clients, 'other', 'cloud'].includes(id) || typeof enable !== 'boolean' || id === 'cloud' && enable)
      throw new Error('Invalid assistant.')
    const edits = []
    const targets = id === 'cloud' ? ['code', 'desktop'] : id === 'other' ? [] : [id]
    for (const target of targets) {
      const app = client(target)
      if (id === 'cloud' && app.status === 'custom') throw new Error('Custom Claude configuration.')
      edits.push(app.edit(enable))
      if (target === 'code') {
        delete saved.restoreClaudeFilters
        if (enable || owned.url || owned.tools) edits.push(filters().edit(enable))
      }
    }
    if (enable) {
      if (token !== undefined) {
        if (typeof token !== 'string' || !token) throw new Error('Invalid token.')
        Object.assign(saved, { server: address, token })
      } else if (!hasToken) throw new Error('Connect to the board first.')
      // Restoring shared access can happen from any app. Leave unrelated Claude setups alone.
      if (saved.restoreClaudeFilters) {
        if (clientStatus('code') === 'local') edits.push(filters().edit(true))
        delete saved.restoreClaudeFilters
      }
    } else if (id === 'other') {
      delete saved.token
      if (owned.url || owned.tools) {
        saved.restoreClaudeFilters = true
        edits.push(filters().edit(false))
      }
    }
    write(edits)
  }
  return { status, update, reconcile }
}
