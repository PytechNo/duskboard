import Stripe from 'stripe'
import { fail } from './auth.js'

export const day = 864e5
export function writable(workspace, now = Date.now()) {
  switch (workspace.status) {
    case 'complimentary':
    case 'active': return true
    case 'trial': return now < workspace.trial_end
    case 'past_due': return now < workspace.status_since + 3 * day
    default: return false
  }
}

export function billing(db, origin, env = process.env, client) {
  const prices = { personal: env.STRIPE_PERSONAL_PRICE, team: env.STRIPE_TEAM_PRICE }
  const enabled = !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && prices.personal && prices.team)
  const stripe = client ?? (enabled && new Stripe(env.STRIPE_SECRET_KEY, { timeout: 10000 }))
  async function checkout(workspace, email) {
    if (!enabled) throw fail(503, 'Billing is not configured.')
    if (workspace.status === 'complimentary') throw fail(409, 'This workspace already has complimentary access.')
    const { id } = workspace
    let customer = workspace.customer
    if (!customer) {
      const created = await stripe.customers.create({ email, metadata: { workspace: id } }, { idempotencyKey: 'customer-' + id })
      customer = created.id
      db.prepare('UPDATE workspaces SET customer = ? WHERE id = ?').run(customer, id)
    }
    if (workspace.subscription && workspace.status !== 'canceled') {
      return stripe.billingPortal.sessions.create({ customer, return_url: origin })
    }
    // Reuse an open session, even after a reload. Never open two subscriptions for the same workspace.
    if (workspace.checkout) {
      const previous = await stripe.checkout.sessions.retrieve(workspace.checkout)
      if (previous.status === 'open') return previous
      if (previous.status === 'complete') throw fail(409, 'Payment received. Reload in a moment.')
    }
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription', customer, line_items: [{ price: prices[workspace.plan], quantity: 1 }],
      managed_payments: { enabled: true }, subscription_data: { metadata: { workspace: id } },
      success_url: origin + '/#billing', cancel_url: origin,
    }, { idempotencyKey: 'checkout-' + id + '-' + (workspace.checkout ?? workspace.subscription ?? 'first') })
    db.prepare('UPDATE workspaces SET checkout = ? WHERE id = ?').run(session.id, id)
    return session
  }

  // Use the current subscription, not an old snapshot from a delayed or repeated webhook.
  async function webhook(raw, signature) {
    if (!enabled) throw fail(503, 'Billing is not configured.')
    let event
    try { event = stripe.webhooks.constructEvent(raw, signature, env.STRIPE_WEBHOOK_SECRET) }
    catch { throw fail(400, 'Invalid Stripe signature.') }
    if (!['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
      'customer.subscription.paused', 'customer.subscription.resumed'].includes(event.type)) return
    const object = event.data.object
    const id = object.metadata?.workspace
    if (!id) return
    const current = () => db.prepare('SELECT * FROM workspaces WHERE id = ? AND customer = ?').get(id, object.customer)
    if (!current()) return
    const sub = await stripe.subscriptions.retrieve(object.id)
    const w = current()
    if (!w || w.status === 'complimentary' || sub.customer !== w.customer || sub.metadata.workspace !== id) return
    if (w.subscription && sub.id !== w.subscription && (w.status !== 'canceled' || sub.created <= w.sub_created)) return
    if (w.subscription === sub.id && w.status === 'canceled') return
    const price = sub.items.data[0]?.price.id
    const status = price === prices[w.plan] && sub.items.data.length === 1 ? sub.status : 'invalid_price'
    const since = status === w.status ? w.status_since : Date.now()
    db.prepare(`UPDATE workspaces SET subscription = ?, sub_created = ?, status = ?, status_since = ?,
      checkout = NULL WHERE id = ?`).run(sub.id, sub.created, status, since, id)
  }
  return { enabled, checkout, webhook }
}
