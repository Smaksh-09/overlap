This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

Use Node.js 22.18 or newer so Node can run the TypeScript maintenance scripts directly.
Copy `.env.example` to `.env.local` and install the dependencies.

```powershell
npm ci
Copy-Item .env.example .env.local
docker compose up -d --wait
npm run seed:validate
npm run db:migrate
npm run seed
```

`seed:validate` checks the fixture without opening a database connection. Migration
files are applied in order and recorded with a checksum. Add a new numbered file
for schema changes after migration. The seed updates the default workspace's
starter templates, startups, contacts, and their source evidence. Re-running it
preserves entity IDs. It checks startup-domain MX records and applies that status
to a contact email only when its domain matches.

The seed can run with an empty `EMBEDDING_API_KEY`. To populate the cache, set a
key for the configured hosted API and rerun `npm run seed`. A failed embedding
batch leaves its contacts available for deterministic matching. Mailpit is
available locally at http://localhost:8025.

For Vercel, configure `DATABASE_URL` with the managed provider's pooled
connection string. Run migrations and seed separately with the provider's direct
connection in `DATABASE_DIRECT_URL`, which takes precedence for maintenance.

### Profile onboarding

Open `/profile` to load the sample, upload a text PDF, or enter details manually.

### Directory API

- `GET /api/startups` returns `{ startups }` with nested contacts and sources. Optional filters are `q` (name, description, or domain), `country`, `industry` (tag), `workMode`, and `hiringStatus`.
- `GET /api/startups/[id]` returns a startup and its contacts and sources.
- `GET /api/contacts/[id]` returns a contact, its parent startup, sources, and `latestMatch`. The match is null until a completed result is available. A stored result carries a stale flag when the profile or dataset revision changes.
- `POST /api/profile/sample` returns `{ profile }` for editing. Saving still uses `PATCH /api/profile`.

Use the same workspace bearer token as the profile API when `APP_ACCESS_SECRET` is configured.

### Hybrid matches

- `POST /api/matches` uses the saved profile and returns a persisted run with all eligible contacts in `results` and one top-ranked contact per startup in `shortlist`. It returns `409 PROFILE_REQUIRED` before the first profile save.
- `GET /api/matches/[runId]` returns the saved scores, coverage, evidence, and explanations. The response marks the run stale after a profile or dataset revision changes.
- Workspace settings support `blockedCompanies` (startup UUIDs or normalized domains) and `hiringFreshnessDays` (90 by default, measured using India calendar dates).
- When the saved profile and every eligible contact have current vectors from the configured provider, the run uses 75% deterministic score and 25% semantic score. Otherwise every result uses the deterministic score with a null semantic score. The run reports `mode` and a machine-readable `fallbackReason`. Ranking and read endpoints use cached vectors.

To enable Gemini, set `EMBEDDING_PROVIDER=gemini`, `EMBEDDING_MODEL=gemini-embedding-2`, and your server-side `EMBEDDING_API_KEY` in `.env.local` or the Vercel environment. Run `npm run db:migrate`, then `npm run seed`. Save the confirmed profile again to cache its vector. Repeat the seed and save when rotating the key or changing models. For free-tier projects, review Google's data-use terms before enabling hosted embeddings for a real profile. [Google Gemini API pricing and data use](https://ai.google.dev/gemini-api/docs/pricing)

Existing OpenAI-compatible deployments can set `EMBEDDING_PROVIDER=openai-compatible` with their trusted HTTPS base URL and model. Embedding and generative credentials are configured separately.

### Hosted drafting, parsing, and settings

Set `AI_API_KEY` and optionally `AI_MODEL` to enable Gemini for CV parsing and outreach drafting. `gemini-3.5-flash-lite` is the default Gemini model. The server accepts the Google API origin or an explicitly configured, trusted OpenAI-compatible `AI_BASE_URL`. A PDF upload must opt in to hosted parsing.

`GET /api/settings` returns the effective `aiEnabled` state and the read-only `aiConfigured`, `embeddingConfigured`, `mailMode`, and `testRecipient` fields. `PATCH /api/settings` accepts only `{ "aiEnabled": false }` or `true`. Disabling AI switches app requests to rule-based parsing, template drafting, and deterministic ranking. `AI_ENABLED=false` in the server environment overrides the workspace switch.

`POST /api/outreach/draft` tries hosted drafting by default. Pass `aiEnabled: false` to choose the template directly. The resulting record includes `usedEvidenceIds` and any `fallbackReason`, and keeps the same revision-bound approval flow.

Run the matching unit tests with `node --test tests/matching.test.mts`. After `npm run build`, run the HTTP integration test in PowerShell with `$env:MATCH_API_TEST = "1"; node --test tests/matching-api.test.mts`. It uses the configured PostgreSQL database to clone the seeded directory into a temporary schema and removes that schema afterward.

Set `MATCH_API_HYBRID=1` in the same test command to seed into the isolated schema and verify the hybrid path with controlled Gemini responses. Run `node --test tests/hybrid.test.mts` for adapter, cache, and scoring tests.

### Outreach and Mailpit

- Create a template draft with `POST /api/outreach/draft` and `{ "contactId": "<uuid>" }`. Optional fields are `channel`, `templateId`, and `selectedProjectId`. Existing contact or company history returns a duplicate warning. Set `allowDuplicate: true` to confirm a separate draft.
- Read and edit a draft with `GET/PATCH /api/outreach/[id]`. Include the current `revision` with each edit. After saving content, send a separate PATCH with `{ "revision": 2, "approve": true }` using the saved revision number. Record actual external outreach with `status: "CONTACTED"` and `confirmContacted: true`.
- Track history with `GET /api/outreach`. Filter with `status`, `channel`, or `due=true`. Use `nextFollowUpAt` on PATCH to set an ISO datetime.
- Run `docker compose up -d mailpit` and set `MAIL_MODE=test`, `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, and `TEST_EMAIL_TO=test@example.test` for local test delivery. The draft response includes the configured test mailbox. Send an approved revision with `POST /api/outreach/[id]/test-send` and `{ "idempotencyKey": "<unique key>", "revision": 2 }`. Reuse that key to read the outcome. Open the [local Mailpit inbox](http://localhost:8025).
- Ethereal SMTP acceptance can include a preview link. The app saves the link with the acceptance event and shows it in the composer after returning to the draft. A failed send can be retried with a fresh key. For an uncertain outcome, check the test inbox and confirm the retry in the composer before sending again.

Run `node --test tests/outreach.test.mts` for unit tests. With Mailpit running and the production build available, run the integration test in PowerShell with `$env:OUTREACH_API_TEST = "1"; node --test tests/outreach-api.test.mts`. It copies seeded fixtures into a temporary PostgreSQL schema and sends only to a local `.test` capture address.
Review and save the form, then refresh to see the saved revision. Concurrent edits
to an older revision return HTTP 409. Hosted access requires the workspace
password configured in `APP_ACCESS_SECRET`. Set `AI_API_KEY` and `AI_MODEL` to
enable hosted extraction when the user consents. Local extraction reads up to the
first 30 pages and 30,000 characters. Confirmed profile saves refresh the matching
embedding when its content changes and an embedding provider is available.

Run `node --test tests/profile.test.mts` for the profile fixture and parser check.
Setting `PROFILE_DB_TEST=1` also runs the committed save/reload/revision check
against your migrated database in a temporary workspace.

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
