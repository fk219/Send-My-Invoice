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
| `APP_URL` | yes | Public origin used for cookies and same-origin checks |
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
- Per-user clients and invoices; no cross-account reads.
- Client create/edit/delete.
- Invoice create/edit, status lifecycle, duplicate-number protection.
- Server-side invoice totals for list/reporting.
- Dashboard, templates, live preview, PDF export.
- Email and reminder drafts through the user's mail client.
- JSON snapshot export.

## Deliberate limitations

- **No billing/subscription checkout yet.** Signup is open; pricing/payment can
  be added later without changing the data model.
- **No transactional email provider yet.** “Email” and “Remind” open a
  pre-filled mail draft; the PDF is downloaded and attached manually.
- **No password reset / email verification yet.** Add a transactional email
  provider before opening self-serve signups to unknown users.
- **No public invoice portal.** Invoices are private to the account.
- **No team workspaces yet.** One account owns its data.
- **In-memory rate limiting.** Vercel function instances do not share memory.
  Use a shared store (for example Upstash) before high-traffic public launch.

## Security notes

- Passwords are bcrypt-hashed with cost 12.
- Session tokens are random, stored only as SHA-256 hashes, HttpOnly,
  SameSite=Lax, Secure when `APP_URL` is HTTPS.
- State-changing API calls check the request origin.
- Auth endpoints are rate-limited per function instance.
- Helmet is enabled; CSP is intentionally disabled for the current inline-style
  UI and should be tightened before a public launch.
- Never commit `.env` or real database URLs.
