# Overlap

Overlap helps you find startup founders worth reaching out to. Add a profile, run a match, and open a founder’s page to see what drove the score and where the information came from. From there you can draft a message, preview a test email, and track follow-ups.

The seed includes 32 startups and 47 contacts. The app uses Next.js, TypeScript, PostgreSQL with `pg`, and Nodemailer.

## Run it locally

Use Node.js 22.18 or newer. The database scripts run directly in Node.

1. Install dependencies and copy `.env.example` to `.env.local` if you haven’t already. Keep your real credentials in `.env.local`, which Git ignores.

   ```powershell
   npm ci
   if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
   ```

2. Choose a database. With **Neon**, set `DATABASE_URL` to your pooled connection string and `DATABASE_DIRECT_URL` to the direct connection string for the same database. The migration and seed scripts prefer the direct connection when you set it. Docker is optional with Neon and Ethereal, or with Neon alone if you leave test mail disabled. [Neon connection guide](https://neon.com/docs/connect/connect-from-any-app)

   For **local PostgreSQL and Mailpit**, keep the local database URL from `.env.example` and start the bundled services:

   ```sh
   docker compose up -d --wait
   ```

3. Apply the migrations, seed the directory, and start the app.

   ```sh
   npm run db:migrate
   npm run seed
   npm run dev
   ```

Open [http://localhost:3000](http://localhost:3000). To try the full flow without a CV, go to **Profile**, click **Load Sample Profile**, and save. The app takes you to **Discover** so you can run a match. If you upload a PDF, review the extracted fields before saving.

Run `npm run seed:validate` if you only want to check the seed file. It runs without a database connection. You can rerun `npm run seed` to update the directory and starter templates. Existing startup and contact IDs are preserved.

## How matching works without API keys

Leave `AI_API_KEY` and `EMBEDDING_API_KEY` blank to try the app without hosted AI. Text PDFs use the local parser, outreach drafts use the saved templates, and **Discover** scores every eligible contact with the same fixed weights. You still get match reasons and evidence coverage. The run shows **Deterministic-Only** and explains why semantic scoring was skipped.

The two keys control different parts of the app. Set `AI_API_KEY` to enable hosted CV parsing and drafting. Set `EMBEDDING_API_KEY`, rerun `npm run seed`, and save the profile again to enable hybrid matching. A hybrid run uses 75% deterministic scoring and 25% semantic similarity when the saved profile and every eligible contact have valid cached embeddings. If a required vector is missing or stale, the entire run uses deterministic scoring.

## Preview a test email

Mail is disabled by default. You can still create, edit, and copy drafts. With test mail on, Overlap sends only to `TEST_EMAIL_TO` after you approve the saved draft.

### Ethereal

Use the SMTP credentials from an Ethereal test account. Put the account’s email address in `SMTP_USER`, `MAIL_FROM`, and `TEST_EMAIL_TO`, and its SMTP password in `SMTP_PASS`. Ethereal captures the message for preview. [Ethereal setup guide](https://nodemailer.com/guides/testing-with-ethereal)

```dotenv
MAIL_MODE=test
SMTP_HOST=smtp.ethereal.email
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your_account@ethereal.email
SMTP_PASS=your_ethereal_smtp_password
MAIL_FROM=your_account@ethereal.email
TEST_EMAIL_TO=your_account@ethereal.email
```

Restart the dev server after changing the settings. In the composer, save the draft and choose **Send Test Email**. When Ethereal supplies a preview URL, the composer shows **View delivered email (Ethereal)** and keeps the link with the send event.

### Mailpit

With the Compose services running, set `MAIL_MODE=test` in `.env.local` and keep the Mailpit settings from `.env.example`. Leave `SMTP_USER` and `SMTP_PASS` blank. After sending a test, open [the Mailpit inbox](http://localhost:8025).

## Checks and deployment

```sh
npm run lint
npm run typecheck
node --test tests/*.test.mts
npm run build
```

The database and SMTP integration tests are opt-in. To run the outreach integration test, start Mailpit, build the app, and run this from PowerShell:

```powershell
$env:OUTREACH_API_TEST = "1"
node --test tests/outreach-api.test.mts
```
Live URL: overlap-gray-ten.vercel.app
For a hosted deployment, set `APP_ACCESS_SECRET` to a workspace password and add the database and any optional AI or SMTP settings in the hosting dashboard. Run `npm run db:migrate` and `npm run seed` against the target database as separate setup steps.
