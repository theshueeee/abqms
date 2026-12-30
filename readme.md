# DentaQueue

DentaQueue is a browser-based appointment and walk-in queue system for the General/Outpatient
Dental Clinic, Faculty of Dentistry, Universiti Malaya.

## Foundation workspace

- `apps/api`: TypeScript Express REST API.
- `apps/web`: Next.js App Router frontend with TailwindCSS.
- `apps/api/prisma`: Prisma schema and migrations for PostgreSQL.
- `cypress`: end-to-end smoke tests.

## Local setup

1. Install Node.js 20 or newer and PostgreSQL.
2. Copy `.env.example` to `apps/api/.env` and set `DATABASE_URL` to the pooled Neon URL and
   `DATABASE_URL_UNPOOLED` to the direct Neon URL. The pooled URL is used by the running API; Prisma
   uses the unpooled URL for migrations.
3. Run `npm install`.
4. Run `npm run db:generate`.
5. Run `npm run db:migrate --workspace apps/api -- --name init`.
6. Start both applications with `npm run dev`.

The API is available at `http://localhost:4000`, the web app at `http://localhost:3000`, and the
health check at `http://localhost:4000/api/health`.

## Validation

- `npm run build` builds both applications.
- `npm test` runs the API typecheck and web production build.
- `npm run test:e2e` runs Cypress against a running API.

The API test runner uses `DATABASE_URL_UNPOOLED` to avoid routing test connections through the Neon pooler. Configure it for a non-production test database before running the suite.

### Walk-in end-to-end tests

`cypress/e2e/f07-walkin-e2e.cy.ts`, `cypress/e2e/f08-live-queue-e2e.cy.ts`, `cypress/e2e/f09-master-view-e2e.cy.ts`, `cypress/e2e/f11-time-off-e2e.cy.ts`,
`cypress/e2e/f17-settings-e2e.cy.ts`, `cypress/e2e/f18-schedule-e2e.cy.ts` and
`cypress/e2e/f16-followup-e2e.cy.ts`, `cypress/e2e/f10-override-e2e.cy.ts`, `cypress/e2e/f13-analytics-e2e.cy.ts`,
`cypress/e2e/f03-admins-e2e.cy.ts`, `cypress/e2e/f04-services-e2e.cy.ts`, `cypress/e2e/f05-checkin-e2e.cy.ts`,
`cypress/e2e/f15-audit-e2e.cy.ts` and `cypress/e2e/f19-mediation-e2e.cy.ts` use the real API and database, and are
skipped unless an admin is configured.
Use a disposable **local** database with all migrations applied and an admin from `bootstrap:admin`, then:

1. Run the API on port 4000 with `CLINIC_MOCK_NOW=2030-02-10T03:00:00.000Z` (morning).
2. Run a second API on the same database with `API_PORT=4001` and `CLINIC_MOCK_NOW=2030-02-10T05:00:00.000Z`
   (afternoon), and the web app on port 3000.
3. Set `CYPRESS_ADMIN_EMAIL`, `CYPRESS_ADMIN_PASSWORD`, `CYPRESS_PM_API_URL=http://localhost:4001` and
   `E2E_DATABASE_URL`, then run `npm run test:e2e`.

Recreate the database before each run. `f11-time-off-e2e` leaves a doctor on leave, so on a second run
against the same database the walk-in tests in it and in `f07-walkin-e2e` can fail.

Deployment uses NeonDB for PostgreSQL, Vercel for `apps/web`, and Render for `apps/api`. Production
migrations must run through the API release process using the configured `DATABASE_URL`; secrets are
provided by the hosting platforms and are never committed. Set `TRUST_PROXY=1` on Render, so the
audit log (`F-15`) and the login throttle see each client's real IP. Leave it at `0` when nothing
sits in front of the API.

Notifications (`F-14`) need two more sets of API secrets, both optional: without them the feature turns
itself off with a warning. For Web Push, generate a key pair once with `npm exec -w apps/api -- web-push generate-vapid-keys` (from the repo root)
and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address). For the
password-reset email, set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` (for Gmail:
`smtp.gmail.com`, port 465 and an app password), and `WEB_APP_URL` to the web app's public address. Web Push
needs HTTPS, except on `localhost`.

AI summaries on Account review (`F-20`) need `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL` on the API, for any
service with an OpenAI-compatible chat endpoint. Without all three the button is hidden. Do not set them where
there are real patients until `OQ-29` is closed.

## Neon setup

The linked Neon project uses the `production` branch and provisions PostgreSQL. After authenticating
with the Neon CLI, refresh the API environment and deploy the branch policy with:

```powershell
neon env pull --file apps/api/.env --service postgres
neon deploy
```

`DATABASE_URL` is the pooled runtime connection and `DATABASE_URL_UNPOOLED` is the direct migration
connection. The API loads both from `apps/api/.env`; this file is ignored and must never be committed.