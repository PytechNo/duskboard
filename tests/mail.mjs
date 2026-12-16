// Loaded only in a test server. No actual emails leave the test suite.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://api.resend.com/emails')
  const { text } = JSON.parse(options.body)
  writeFileSync(process.env.TEST_OUTBOX, text.match(/#link=([\w-]+)/)[1])
  return new Response('{}')
}
