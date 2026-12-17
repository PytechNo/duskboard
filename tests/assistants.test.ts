import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { parse } from 'smol-toml'

const modulePath = '../electron/assistants.js'
const { assistants, assistantFiles } = await import(modulePath)
const address = 'https://board.example.com'
const webTools = 'mcp__*__duskboard_web_*'
const rule = { serverUrl: address + '/mcp' }
const mcp = { command: 'C:\\Program Files\\Duskboard\\Duskboard.exe', args: ['C:\\local\\Duskboard\\mcp.mjs'],
  env: { ELECTRON_RUN_AS_NODE: '1' } }
const read = (file: string) => readFileSync(file, 'utf8')
const json = (file: string) => JSON.parse(read(file))

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'duskboard-assistants-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const files = assistantFiles({ CODEX_HOME: join(home, 'codex'), CLAUDE_CONFIG_DIR: join(home, 'custom'), APPDATA: home }, home, 'win32')
  const connection = join(home, 'connection.json')
  const setup = () => assistants({ files, mcp, connection, address })
  for (const file of [files.codex, files.code, files.desktop]) mkdirSync(dirname(file), { recursive: true })
  writeFileSync(files.code, '{"numStartups":4}')
  return { files, connection, setup }
}

test('Codex adds exactly one stdio server and keeps all other config and comments, even after reconnect', t => {
  const { files, setup, connection } = fixture(t)
  const before = '# theme\r\n[projects."D:/code"]\r\ntrust_level = "trusted"\r\n[mcp_servers.demo]\r\nurl = "https://example.com"\r\n'
  writeFileSync(files.codex, before)
  setup().update('codex', true, 'secret')
  const connected = read(files.codex)
  assert.ok(connected.startsWith(before))
  assert.ok(!connected.includes('secret'))
  assert.deepEqual(JSON.parse(JSON.stringify(parse(connected).mcp_servers)).duskboard, mcp)
  assert.equal(setup().status().apps.codex, 'local')
  setup().update('codex', true)
  assert.equal(read(files.codex), connected)
  assert.equal(existsSync(files.settings), false)
  assert.equal(existsSync(files.desktop), false)
  assert.deepEqual(json(connection), { server: address, token: 'secret' })
  const after = '\r\n# new project\r\n[projects."D:/two"]\r\ntrust_level = "trusted"\r\n'
  writeFileSync(files.codex, connected + after)
  setup().update('codex', false)
  assert.equal(read(files.codex), before + after)
})

test('Claude Code filters the CLI URL and Desktop web tools once, then restores both settings on web-only', t => {
  const { files, setup, connection } = fixture(t)
  const settings = { deniedMcpServers: [{ serverName: 'other' }], permissions: { allow: ['Read'] } }
  writeFileSync(files.settings, JSON.stringify(settings))
  writeFileSync(files.desktop, JSON.stringify({ theme: 'dark', mcpServers: { duskboard: mcp } }))
  setup().update('code', true, 'secret')
  setup().update('code', true)
  assert.deepEqual(json(files.settings), { deniedMcpServers: [...settings.deniedMcpServers, rule],
    permissions: { ...settings.permissions, deny: [webTools] } })
  assert.deepEqual(json(files.code), { numStartups: 4, mcpServers: { duskboard: { type: 'stdio', ...mcp } } })
  assert.equal(setup().status().filter, 'local')
  assert.equal(setup().status().apps.desktop, 'local')
  setup().update('cloud', false)
  assert.deepEqual(json(files.settings), settings)
  assert.deepEqual(json(files.desktop), { theme: 'dark', mcpServers: {} })
  assert.deepEqual(json(files.code), { numStartups: 4, mcpServers: {} })
  assert.deepEqual(json(connection), { server: address, token: 'secret' })
  setup().update('other', false)
  assert.equal(setup().status().tokenId, undefined)
})

test('existing URL rules survive removal and custom MCP entries are never replaced', t => {
  const { files, setup } = fixture(t)
  const before = '{"deniedMcpServers":[{"serverUrl":"https://board.example.com/mcp"}]}'
  writeFileSync(files.settings, before)
  setup().update('code', true, 'secret')
  assert.equal(setup().status().filter, 'custom')
  assert.equal(setup().status().userFilter, true)
  assert.deepEqual(json(files.settings).permissions.deny, [webTools])
  setup().update('code', false)
  assert.deepEqual(json(files.settings), JSON.parse(before))
  const toml = '[mcp_servers.team]\nurl = "https://board.example.com/mcp"\n'
  writeFileSync(files.codex, toml)
  writeFileSync(files.desktop, '{"mcpServers":{"duskboard":{"command":"mine"}}}')
  for (const id of ['desktop', 'codex']) {
    assert.equal(setup().status().apps[id], 'custom')
    assert.throws(() => setup().update(id, true))
  }
  assert.throws(() => setup().update('cloud', false))
  assert.equal(read(files.codex), toml)
  assert.equal(json(files.desktop).mcpServers.duskboard.command, 'mine')
})

test('an existing local Claude Code installation can add the filters without replacing its token', t => {
  const { files, setup, connection } = fixture(t)
  writeFileSync(files.code, JSON.stringify({ numStartups: 4, mcpServers: { duskboard: { type: 'stdio', ...mcp } } }))
  writeFileSync(connection, JSON.stringify({ server: address, token: 'secret' }))
  const original = read(files.code)
  assert.equal(setup().status().filter, 'off')
  assert.equal(existsSync(files.settings), false)
  setup().update('code', true)
  assert.equal(setup().status().filter, 'local')
  assert.equal(read(files.code), original)
  assert.equal(json(connection).token, 'secret')
  assert.equal(existsSync(files.desktop), false)
})

test('disconnect keeps user rules, empty lists and permissions changed after connecting', t => {
  const { files, setup, connection } = fixture(t)
  for (const original of [
    { deniedMcpServers: [], permissions: { deny: [] } },
    { permissions: { deny: ['Bash(curl *)', webTools] } },
    { deniedMcpServers: [rule], permissions: { deny: [webTools] } },
  ]) {
    writeFileSync(files.settings, JSON.stringify(original))
    setup().update('code', true, 'secret')
    const settings = json(files.settings)
    assert.equal(settings.permissions.deny.filter((d: string) => d === webTools).length, 1)
    settings.permissions.allow = ['Read']
    writeFileSync(files.settings, JSON.stringify(settings))
    setup().update('code', false)
    assert.deepEqual(json(files.settings), { ...original, permissions: { ...original.permissions, allow: ['Read'] } })
    assert.deepEqual(json(connection), { server: address, token: 'secret' })
  }
})

test('removing and restoring shared access also removes and restores the filters', t => {
  const { files, setup } = fixture(t)
  setup().update('code', true, 'secret')
  const active = json(files.settings)
  setup().update('other', false)
  assert.deepEqual(json(files.settings), {})
  assert.equal(setup().status().apps.code, 'local')
  setup().update('other', true, 'new-secret')
  assert.deepEqual(json(files.settings), active)
  setup().update('other', false)
  setup().update('codex', true, 'another-secret')
  assert.deepEqual(json(files.settings), active)
  setup().update('codex', false)
  assert.deepEqual(json(files.settings), active)
})

test('external removal or a missing Claude config clears only managed rules, even after restarting', t => {
  const { files, setup, connection } = fixture(t)
  const before = { permissions: { deny: ['WebFetch'] } }
  writeFileSync(files.settings, JSON.stringify(before))
  setup().update('code', true, 'secret')
  writeFileSync(files.code, '{"mcpServers":{"other":{"command":"other"}}}')
  setup().reconcile()
  assert.deepEqual(json(files.settings), before)
  assert.deepEqual(json(connection), { server: address, token: 'secret' })
  setup().update('code', true)
  writeFileSync(files.code, '{"mcpServers":{"duskboard":{"command":"mine"}}}')
  setup().reconcile()
  assert.deepEqual(json(files.settings), before)
  assert.equal(json(files.code).mcpServers.duskboard.command, 'mine')
  writeFileSync(files.code, '{}')
  setup().update('code', true)
  rmSync(files.code)
  setup().reconcile()
  assert.deepEqual(json(files.settings), before)
  assert.equal(existsSync(files.code), false)
})

test('an older managed URL gains the web tool filter and both are released on disconnect', t => {
  const { files, setup, connection } = fixture(t)
  writeFileSync(files.code, JSON.stringify({ mcpServers: { duskboard: { type: 'stdio', ...mcp } } }))
  writeFileSync(connection, JSON.stringify({ server: address, token: 'secret', claudeFilter: rule.serverUrl }))
  writeFileSync(files.settings, JSON.stringify({ deniedMcpServers: [rule] }))
  setup().reconcile()
  assert.deepEqual(json(files.settings), { deniedMcpServers: [rule], permissions: { deny: [webTools] } })
  setup().update('code', false)
  assert.deepEqual(json(files.settings), {})
  assert.deepEqual(json(connection), { server: address, token: 'secret' })
})

test('broken files or a concurrent edit cannot leave the local server and its filter half configured', t => {
  const { files, setup, connection } = fixture(t)
  writeFileSync(files.settings, '{"deniedMcpServers":{}}')
  writeFileSync(files.codex, 'a = [')
  const status = setup().status()
  assert.equal(status.filter, 'invalid')
  assert.equal(status.apps.codex, 'invalid')
  assert.throws(() => setup().update('code', true, 'secret'))
  assert.throws(() => setup().update('codex', true, 'secret'))
  assert.throws(() => setup().update('../../bad', true, 'secret'))
  for (const permissions of [null, [], { deny: 'Read' }]) {
    writeFileSync(files.settings, JSON.stringify({ permissions }))
    assert.equal(setup().status().filter, 'invalid')
    assert.throws(() => setup().update('code', true, 'secret'))
    assert.deepEqual(json(files.settings), { permissions })
  }
  assert.equal(read(files.codex), 'a = [')
  assert.equal(existsSync(connection), false)
  writeFileSync(files.settings, '{}')
  const old = setup()
  writeFileSync(connection, '{"updated":true}')
  assert.throws(() => old.update('code', true, 'secret'))
  assert.equal(read(files.settings), '{}')
  assert.equal(read(files.code), '{"numStartups":4}')
  assert.equal(read(connection), '{"updated":true}')
})
