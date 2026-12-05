# Clarity Invoice — SaaS

**Live:** https://clarity-invoice.vercel.app

Clarity is a multi-user invoice workspace for freelancers and small businesses.
Every account has private clients, invoices and a business profile backed by
Postgres.

The production stack is deliberately small:

- **Frontend:** Vite + React 19, served by Vercel.
- **API:** Express 5 in one Vercel Node function (`api/[...path].mjs`).
- **Database:** Neon Postgres through the pooled connection string.
- **Auth:** email/password, bcrypt, HttpOnly cookie sessions.
- **PDF:** generated in the browser from the invoice preview.

No separate API host, container, or ORM. One repository, one Vercel project, one
Neon database.

## Local development

Prerequisites: Node.js 22+ and a Neon database (or any Postgres database).

```bash
npm install
cp .env.example .env
# put the pooled Neon URL in DATABASE_URL
# put the direct Neon URL in DATABASE_URL_UNPOOLED
npm run db:init
npm run dev:all
```

- Web UI: `http://localhost:3000`
- API: `http://localhost:8787`
- Vite proxies `/api` to the API server.

If you only want one process at a time:

```bash
npm run dev:server   # API
npm run dev          # Vite UI
```

## Environment

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Pooled Neon connection used by the app |
| `DATABASE_URL_UNPOOLED` | for schema changes | Direct Neon connection for `db:init` |
| `APP_URL` | yes | Public origin used for cookies, same-origin checks and share links |
| `RESEND_API_KEY` | for email | Resend sending key scoped to the verified domain |
| `EMAIL_FROM` | for email | Sender, e.g. `Clarity <no-reply@fkodelabs.com>` |
| `ALERT_EMAIL` | for monitoring | Recipient for the hourly health-check alert |
| `CRON_SECRET` | optional | Require `Authorization: Bearer …` on `/api/cron/heartbeat` |
| `PORT` | no | Local API port, default `8787` |
| `NODE_ENV` | no | `production` enables secure cookies on HTTPS |

On Vercel, set `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `APP_URL` in
**Project → Settings → Environment Variables**. `APP_URL` must be the exact
public origin, for example `https://clarity-invoice.vercel.app`.

## Neon setup

1. Create a Neon project.
2. Copy the **pooled** connection string into `DATABASE_URL`.
3. Copy the **direct** connection string into `DATABASE_URL_UNPOOLED`.
4. Run `npm run db:init` from your machine once.

The schema is in `server/schema.sql`. Every business table is scoped by
`user_id`; the API always filters by the authenticated session user.

## Deploy to Vercel

1. Push this repository to GitHub.
2. Import it in Vercel as a Vite project.
3. Add the three environment variables above.
4. Deploy.

Vercel builds the SPA into `dist` and deploys `api/[...path].mjs` as the API.
The Express app keeps using the pooled Neon connection across warm invocations.

To deploy from the CLI:

```bash
vercel --prod
```

After the first deployment, set `APP_URL` to the final production URL and
redeploy so session cookies use the correct origin.

## What is included

- Email/password signup and login, secure cookie sessions, sign out.
- Email verification and password reset through Resend, with single-use hashed tokens and session revocation.
- Per-user clients and invoices; no cross-account reads.
- Client create/edit/delete.
- Invoice create/edit, status lifecycle, duplicate-number protection.
- Server-side invoice totals for list/reporting.
- Dashboard, templates, live preview, PDF export.
- **Public invoice portal:** create a read-only `/i/<token>` link, copy it from the dashboard, print or save it as PDF; the link can be revoked.
- **One-click client reminders:** send a payment reminder through Resend with the invoice balance and public link; the dashboard records the last reminder and count.
- **Recurring invoices:** weekly, monthly or quarterly schedules; a daily Vercel cron creates draft copies with fresh numbers and due dates. Pause or stop the schedule from the dashboard.
- **Automatic reminders:** pick offsets before, on and after the due date in Settings. A daily cron emails unpaid invoices once per offset; pause or resume automatic reminders per invoice from the dashboard. Manual reminders still work.
- **Delivery tracking:** Resend status (sent, delivered, opened, bounced, delayed or marked spam) appears under the invoice. Click the reminder line for the full event history. A signed Resend webhook updates it in real time; an hourly poll can refresh status if a read-only Resend key is configured.
- **Team workspaces:** invite by email as an editor or viewer. Existing accounts join immediately; new emails get a seven-day join link that creates the account and lands in the shared workspace. Editors share invoices, clients, branding and reminders; viewers get read-only access. Owners switch between their own workspace and shared workspaces from the sidebar.
- Email and reminder drafts through the user's mail client.
- JSON snapshot export.
- **Self-serve account deletion:** password + typed confirmation, cascading profile, clients, invoices, sessions and public links.
- Postgres-backed rate limits shared across serverless instances.
- CSP, HSTS, nosniff, frame denial and clean legal/auth URLs.
- Hourly `/api/cron/heartbeat` that alerts `ALERT_EMAIL` if Postgres is unreachable.

## Deliberate limitations

- **No billing/subscription checkout yet.** Signup is open; pricing/payment can
  be added later without changing the data model.
- **Invoice delivery is still a mail draft.** Clarity sends verification/reset
  email itself, but the invoice PDF is attached manually from the user's mail
  client; provider-delivered invoice email with open tracking is not built.
- **A person can belong to one shared workspace at a time.** Use a separate account for a second team.
- **Recurring invoices create drafts, not sent mail.** The daily job creates the next draft; the user reviews and sends it.
- **Open tracking depends on the Resend domain setting.** Clarity displays whatever Resend reports; if open tracking is disabled on the sending domain, the status stops at delivered.
- **Per-invoice pause stops automatic reminders only.** Manual reminders still send; deleting the invoice or marking it paid stops the schedule.
- **Automatic reminders run once daily at 08:00 UTC.** An invoice created later on its due date may miss the on-the-day offset; send a manual reminder or rely on a later offset.

## Security notes

- Passwords are bcrypt-hashed with cost 12.
- Session tokens are random, stored only as SHA-256 hashes, HttpOnly,
  SameSite=Lax, Secure when `APP_URL` is HTTPS.
- Password reset revokes every session.
- Account deletion requires the current password and a typed `DELETE`, then cascades the user, profile, clients, invoices, sessions and public links.
- State-changing API calls check the request origin.
- Auth and public-invoice endpoints use a Postgres-backed fixed-window rate
  limiter shared by every function instance.
- Helmet sets CSP, HSTS, nosniff, frame denial and a strict referrer policy.
- Public invoice links are bearer tokens; `/i/*` is `noindex`, `no-store` and
  `no-referrer`.
- Never commit `.env` or real database URLs.
