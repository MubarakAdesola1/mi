# Maryam Irekeola — Official Website & Platform

A modern, responsive, high-performance website for **Maryam Irekeola** — PhD Researcher at Kingston University, UX Researcher, Founder of **InsightSpace.Co**, speaker, and research communication advocate.

Inspired by the design architecture and elegance of [olaarowolo.com](https://olaarowolo.com/).

---

## 🌟 Key Features

1. **Brand & Visual Aesthetics**:
   - Styled with **Tailwind CSS**, featuring custom brand palettes (Teal/Emerald for behavioural and sustainability science, Purple for InsightSpace.Co, Slate/Navy for dark mode).
   - Paired typography: **Plus Jakarta Sans** (headings) and **Inter** (body text).
   - Elegant Bento Grid cards with subtle borders, soft shadows, and hover micro-interactions.
   - Ambient background gradient blobs and pulse animations.

2. **Light / Dark Mode**:
   - Full dark mode support toggle with automatic persistence via `localStorage` and system preference detection.

3. **Hero Section with Rotating Badge**:
   - Cyclical animated status pill highlighting her diverse roles (PhD Researcher, InsightSpace.Co Founder, UX Researcher, Research Communication Advocate).
   - High-impact value proposition headline and direct CTAs.

4. **InsightSpace.Co Spotlight**:
   - High-profile feature card with direct links to **TikTok** and **Instagram**.
   - Breakdown of what the platform is, who it is for, and the three core pillars (Demystifying Jargon, Actionable Communication, Researcher Resilience).

5. **Research & Publications Bento Grid**:
   - **BAM 2026 Conference Paper**: Cognitive biases in sustainability decision-making.
   - **EU 6G-VERSUS Project Deliverable**: Multidimensional impact assessment framework.
   - **Hackathon Pedagogy Toolkit**: University-wide experiential learning resource.
   - **Kingston Hive Behavioural Impact Framework**: Community resilience evaluation model.

6. **Speaking & Workshops**:
   - Curated list of conferences, panels, and academic symposiums.
   - Masterclass offerings for academic cohorts and product/strategy teams.

7. **Interactive Modals & Utilities**:
   - **Global Search Modal** (`Cmd/Ctrl + K` or search button) to instantly search all sections and publications.
   - **Consultation / Speaking Booking Modal** for scheduling 1:1 discussions.
   - **Floating Accessibility Font Scaler** (A+ / A / A-) to adjust typography size dynamically.
   - **Interactive Contact Form** with real-time submission confirmation.

---

## Application structure

The portfolio and admin pages retain their HTML/CSS interface. `server.js` serves those pages and the API; `src/` contains database, session, storage, validation, rate-limit, and realtime services. `scripts/` contains build verification, migrations, and administrator provisioning. `test/` contains isolated regression tests.

## Local setup

Use Node.js 24 or newer:

```bash
npm ci
cp .env.example .env.local
```

Fill `.env.local` with a Neon `DATABASE_URL`, S3 endpoint/credentials, and a dedicated `JWT_SECRET` of at least 32 characters. Generate the signing secret with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Set `ADMIN_USERNAME` and `ADMIN_PASSWORD`; passwords require at least 12 characters and at most 72 bytes. Keep these values out of Git.

```bash
npm run db:migrate
npm start
```

Open `http://localhost:8080`. A static HTTP server or directly opening the HTML files cannot run the API.

Migrations run explicitly, inside a transaction, and never create default credentials or fictional publications. Initial administrator provisioning occurs only when both administrator environment variables are provided. To replace an existing administrator password, set those variables and run `npm run admin:provision`. This invalidates sessions signed for the old password. Migration disables the legacy default password; accounts using it need explicit provisioning.

## Verification

```bash
npm test
npm run build
```

Tests use an in-memory PostgreSQL engine and storage fixtures. They make no writes to external services. Build verifies application files and JavaScript without credentials or database access. CI runs both before changes are accepted.

For optional read-only checks against configured Neon/S3 services:

```bash
RUN_SERVICE_CHECKS=1 npm run test:integration
```

## Deployment

Deploy this application to a host that runs Node, with the frontend and API on the same origin.

### Vercel

`vercel.json` and `api/index.js` configure the app for Vercel Serverless Functions while serving `public/assets` from Vercel's CDN via `npm run vercel-build`:

1. Import the repository into Vercel and leave the Framework Preset as **Other** (configured by `vercel.json`).
2. Add your production environment variables in Vercel Project Settings (`DATABASE_URL`, `JWT_SECRET`, `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `AWS_BUCKET`, and optionally `PUBLIC_ORIGIN` if using a custom domain; `NODE_ENV=production` and `TRUST_PROXY=1` are handled on Vercel).
3. Ensure your database is migrated (`npm run db:migrate`) and an admin user is provisioned (`npm run admin:provision`) against the target `DATABASE_URL`.
4. Note Vercel Serverless platform limits: request and response payloads through Serverless Functions are capped at **4.5 MB** (keep uploaded/downloaded PDFs under that size unless using direct object-storage URLs), and in-memory SSE realtime streams (`/api/realtime/stream`) are per-instance rather than shared across serverless invocations.

### Render / Other Node Hosts

`render.yaml` provides a Render configuration with explicit deployment, build checks, a migration step, and readiness monitoring. Import it on Render and provide the required environment values. No hosting account or deployment is created by this repository change. GitHub Actions now validates the application; it no longer publishes the backend source as a static Pages site.

For another Node host, run `npm ci`, `npm test`, `npm run build`, `npm run db:migrate`, and `npm start`. Set `NODE_ENV=production`, your `PUBLIC_ORIGIN`, and `PORT` as needed. Set `TRUST_PROXY=1` only when exactly one trusted reverse proxy sits in front of Express. Secure production cookies require HTTPS. `/api/live` is a process liveness check; `/api/health` returns HTTP 503 when required services are unavailable.

## Sessions and document access

Admin login uses HttpOnly, SameSite cookies, validates the current account and role, and stores revocable session IDs in PostgreSQL. Logout revokes the session and closes its admin event streams. Public realtime events contain refresh notices only; reader leads and complete admin records use an authenticated stream.

Keep the `assets` bucket private, as declared in `neon.ts`. Apply that bucket access setting to existing storage when deploying; changing the local file does not change a remote bucket. The API proxies image covers and PDF reads, validates uploaded file formats, and removes raw storage URLs from public responses. Previously uploaded invalid files are rejected when streamed. Move externally hosted legacy PDFs into this private bucket and update their `pdf_key` through a trusted database migration before serving them; arbitrary external file redirects are disabled.

Public PDF reading remains available through the existing reader. The explicit attachment-download endpoints require a short-lived, document-specific ticket issued after recording registration, or an administrator session. Public previews necessarily expose document bytes, so registration is enforced for the attachment workflow, not as DRM. Existing reader and download modals are retained.
