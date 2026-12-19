// A board that moved for good: a request to its old address gets a permanent redirect to the same path at the new one,
// as a server's DUSKBOARD_SITE address does once the board has its own (server/index.js). Gives the new address, or
// nothing for any other answer. Only the path asked for counts, so a proxy's sign-in page isn't taken for a move, and
// never from HTTPS to plain HTTP.
export function movedTo(asked, response) {
  if (response.status !== 301 && response.status !== 308) return
  try {
    const from = new URL(asked)
    const to = new URL(response.headers.get('location') ?? '', from)
    if (to.origin === from.origin || to.pathname !== from.pathname || to.username || to.password) return
    if (to.protocol !== 'https:' && (to.protocol !== 'http:' || from.protocol === 'https:')) return
    return to.origin
  } catch { /* no usable location */ }
}

// Asks an address, without signing in, whether the board has moved, and where to.
export async function moved(address, send = fetch) {
  const up = new URL('/up', address)
  return movedTo(up, await send(up, { redirect: 'manual', signal: AbortSignal.timeout(5000) }))
}
