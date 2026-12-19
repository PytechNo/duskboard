import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { serve } from './serve'

const file = '../electron/moved.js' // in a variable: moved.js has no types
const answer = (status: number, location?: string) => new Response(null, { status, headers: location ? { location } : {} })

test('a permanent redirect to the same path at another address is a move, and nothing else is', async () => {
  const { movedTo } = await import(file)
  const up = 'https://duskboard.app/up'
  assert.equal(movedTo(up, answer(308, 'https://board.duskboard.app/up')), 'https://board.duskboard.app')
  assert.equal(movedTo(up, answer(301, 'https://board.duskboard.app/up')), 'https://board.duskboard.app')
  // Temporary redirects, such as a proxy's sign-in, other paths and the same address aren't moves.
  assert.equal(movedTo(up, answer(302, 'https://board.duskboard.app/up')), undefined)
  assert.equal(movedTo(up, answer(307, 'https://board.duskboard.app/up')), undefined)
  assert.equal(movedTo(up, answer(308, 'https://login.example.com/?next=/up')), undefined)
  assert.equal(movedTo(up, answer(308, '/up')), undefined)
  assert.equal(movedTo(up, answer(308)), undefined)
  assert.equal(movedTo(up, answer(200)), undefined)
  // Never from HTTPS to plain HTTP or another scheme, nor to an address with credentials. Plain HTTP may go either way.
  assert.equal(movedTo(up, answer(308, 'http://board.duskboard.app/up')), undefined)
  assert.equal(movedTo(up, answer(308, 'ftp://board.duskboard.app/up')), undefined)
  assert.equal(movedTo(up, answer(308, 'https://me:secret@board.duskboard.app/up')), undefined)
  assert.equal(movedTo('http://192.168.1.5:8080/up', answer(308, 'https://board.example.com/up')), 'https://board.example.com')
  assert.equal(movedTo('http://127.0.0.1:1/up', answer(308, 'http://127.0.0.1:2/up')), 'http://127.0.0.1:2')
})

test('moved asks the address for /up without signing in or following the redirect', async () => {
  const { moved } = await import(file)
  const asked: { url: string; init: RequestInit }[] = []
  const send = async (url: URL, init: RequestInit) => { asked.push({ url: url.href, init }); return answer(308, 'https://board.duskboard.app/up') }
  assert.equal(await moved('https://duskboard.app', send), 'https://board.duskboard.app')
  assert.equal(asked.length, 1)
  assert.equal(asked[0].url, 'https://duskboard.app/up')
  assert.equal(asked[0].init.redirect, 'manual')
  assert.equal(asked[0].init.headers, undefined)
})

// The old address of a board that moved: every request goes on, for good, to the same path at the new one.
async function redirector(to: string) {
  const server: Server = createServer((req, res) => res.writeHead(308, { location: to + req.url }).end())
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close() } }
}

test("the MCP server follows a board that moved, with this computer's token", async t => {
  const dir = await mkdtemp(join(tmpdir(), 'duskboard-moved-'))
  const board = await serve(dir)
  t.after(board.stop)
  board.cli('add-user', 'tester')
  const old = await redirector(board.url)
  t.after(old.close)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(import.meta.dirname, '../electron/mcp.js')],
    cwd: dir, env: { ...process.env, DUSKBOARD_REPOS: dir, DUSKBOARD_SERVER: old.url,
      DUSKBOARD_TOKEN: board.cli('add-token', 'tester') } as Record<string, string> }))
  t.after(() => client.close())
  // Twice: the first call finds the move, the second goes straight to the new address.
  for (const call of [1, 2]) {
    const result = await client.callTool({ name: 'list_tasks', arguments: {} }) as { isError?: boolean; content: { text: string }[] }
    assert.ok(!result.isError, `call ${call}: ${result.content[0].text}`)
    assert.ok(Array.isArray(JSON.parse(result.content[0].text).projects))
  }
})
