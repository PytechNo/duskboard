# Hosting multiple workspaces

Use one running container and one persistent volume mounted at `/data`. Keep the default self-hosted setup for a single private board. Hosted mode uses email sign-in, a separate SQLite database for each workspace, and shared accounts in `/data/accounts.db`. The same web, desktop and AI clients work with both modes.

## Configuration

Set runtime environment variables in the deployment service. A private `hosted.json` beside `DUSKBOARD_DB` can supply the same settings as a JSON object of strings. Environment variables take precedence. Make the file readable only by the container user. Keep it out of source control, image builds and public storage.

| Setting | Purpose |
| --- | --- |
| `DUSKBOARD_WORKSPACES` | Enables hosting. Use `/data/workspaces` on the persistent volume. |
| `DUSKBOARD_ORIGIN` | The public HTTPS origin used for email links and billing redirects. |
| `DUSKBOARD_SITE` | Optional. The public site's address, such as `https://duskboard.app`, when the board has its own `DUSKBOARD_ORIGIN`. Its `/` shows the landing page; every other request there is redirected to the same path at `DUSKBOARD_ORIGIN`, which desktop apps that saved the site's address follow and save. Route both addresses to the container. |
| `DUSKBOARD_MIGRATE_OWNER` | Email of the sole existing login for the one-time migration below. Omit on a fresh installation. |
| `RESEND_API_KEY` and `DUSKBOARD_FROM` | A sending key and verified sender for [Resend](https://resend.com/docs/api-reference/emails/send-email). Public registration stays closed until both are set. |
| `DUSKBOARD_TRUST_CLOUDFLARE` | Set to `1` only behind an origin restricted to Cloudflare with trusted forwarding. Otherwise request limits use the connecting address, which can be the proxy. |
| `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` | Stripe API and endpoint signing secrets from the same environment. |
| `STRIPE_PERSONAL_PRICE` and `STRIPE_TEAM_PRICE` | Separate monthly recurring Stripe price IDs. Configure the actual amounts and currency in Stripe. |
| `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | S3 endpoint, private bucket and bucket-scoped credentials for off-site backups. Use a different bucket from public downloads. |

Restart after changing settings. The health check stays at `/up`. AI apps connect at `DUSKBOARD_ORIGIN` followed by `/mcp`. An anonymous `GET /api/plan` should answer 401 with `hosted` set to true. No setup code is used in hosted mode.

## Moving one existing board

1. Check the current database and take a consistent SQLite backup. Verify it with `PRAGMA quick_check`. Stop the old writer before starting hosted mode. Avoid overlapping deployments for this cutover.
2. Set the workspaces folder, origin and migration email. Keep `DUSKBOARD_DB` pointing at the original file. Start the container with the same volume. Migration requires exactly one local login and no existing hosted accounts. It creates a complimentary Team workspace and preserves the board, repo log, password, active sessions and workspace-scoped AI tokens. The original file stays in place.
3. Check the task and project counts, sign in with the new email and the previous password, and verify the account shows complimentary access. A migration record prevents repeated imports on restart. Remove the migration email after verification. Keep the folder and origin set.
4. For immediate rollback before new edits, stop the container and restore the previous configuration and image against the original database. After any hosted changes, export or back up the current data first. The original file does not receive new edits.

The owner grant is made by the server during migration. Public registration cannot select it. The self-hosted `add-user` and `add-token` commands are disabled on hosted instances.

## Accounts and billing

Sign-up verifies the email address with a one-use link, then starts a seven-day Personal trial without a card. In Settings, a user can create one Team workspace sharing the original trial deadline. Owners can invite up to nine other people. Team invitations expire after seven days. Sign-up and reset links expire after 30 minutes. Resetting a password signs out other sessions and revokes AI tokens.

Use [Stripe Managed Payments Checkout](https://docs.stripe.com/payments/managed-payments/set-up) with eligible products and tax codes. Configure the customer portal for payment updates and cancellation. Keep plan switching disabled in the portal. Configure a [signed webhook endpoint](https://docs.stripe.com/webhooks) at `/api/stripe` for `customer.subscription.created`, `updated`, `deleted`, `paused` and `resumed` under that prefix. Verify checkout and webhook delivery in a sandbox before accepting live payments. The intended monthly prices are about $6 Personal and $29 Team, flat for ten people including the owner.

Expired trials, unpaid subscriptions and canceled workspaces allow reading and export. Past-due subscriptions have three days of grace. A canceled workspace is removed after 30 days. Complimentary access never expires and has no Checkout flow.

## AI apps

AI apps such as Claude connect to `https://<origin>/mcp` and sign in with OAuth. Discovery metadata is at
`/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, and apps register themselves at
`/oauth/register`. When an app connects, the board asks the signed-in person to allow it and, if they belong to
several workspaces, which one it opens. Each grant opens that one workspace, like a session. Grants are stored hashed
in `accounts.db`. Resetting a password or leaving the workspace ends them. Read-only workspaces answer read tools and
refuse the others. AI tokens from Settings also work at `/mcp` as bearer tokens. Grants don't follow a self-hosted
export: apps connect again to the new server.

## Backups and export

Hosted snapshots in `/data/backups/hosted` cover accounts and changed boards daily. Unchanged boards get a fresh copy at least weekly. Keep a 14-day expiration policy on the private bucket's `duskboard/` prefix. Failed uploads retry hourly. Check logs and test restores regularly. Restore the accounts database and the corresponding workspace files together while stopped. Keep the server configuration backed up separately.

To leave hosting, use Settings → Download self-hosted database in a browser and confirm the owner's password. Put the downloaded `duskboard.db` in the free container's volume and start it without hosted configuration. The owner signs in with the same email and password. AI tokens for this workspace follow the export. Other members have local login records with fresh unknown passwords. Issue them new passwords with `add-user`, which also revokes that member's tokens. Hosted sessions and other members' hosted password hashes stay out of the file.
