<p align="center">
  <a href="https://app.webecotech.com">
    <img src=".github/assets/logo.png" alt="ecoTEXT logo" width="96" height="96">
  </a>
</p>

<h1 align="center">ecoTEXT — MySQL SMS Gateway</h1>

<p align="center">
  <b>100% MySQL. No MongoDB. No Redis.</b><br>
  Turn an Android phone into an SMS API. Send and receive messages from your apps, scripts and services through a plain REST API — self-hosted, on your own SIM and carrier plan.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/database-MySQL%208%2B-00758f" alt="MySQL 8+">
  <img src="https://img.shields.io/badge/cache%20%2F%20queue-none%20%E2%80%94%20MySQL-10b981" alt="No Redis">
  <img src="https://img.shields.io/badge/node-24%2B-339933" alt="Node 24+">
  <img src="https://img.shields.io/badge/Android-Kotlin-3ddc84" alt="Android Kotlin">
</p>

---

## This fork is MySQL-only

> **MongoDB and Redis have been removed completely.**
>
> This is a fork of [textbee](https://github.com/textbee/textbee) whose entire data layer was rewritten for **MySQL 8+**. There is no Mongo driver, no Mongoose model, no Redis client and no BullMQ worker anywhere in the tree. Queues, distributed locks, counters and background jobs all run on MySQL itself.

| Concern | Upstream textbee | This fork |
| --- | --- | --- |
| Primary database | MongoDB + Mongoose | **MySQL 8+ + TypeORM** |
| Schema management | Mongoose models | **7 SQL migrations** (`api/src/database/migrations`) |
| Job queue | Redis + BullMQ | **`background_jobs` MySQL table** with `locked_until` claims |
| Distributed locks | Redis | **MySQL `GET_LOCK()` / `RELEASE_LOCK()`** |
| Scheduled jobs | Redis queue | **`@nestjs/schedule` cron sweeps** |
| Docker services | MongoDB, Redis, API, Web | **MySQL, API, Web — that's it** |
| API contract | `/api/v1` | **unchanged** — web and Android clients keep working |

Everything that used to be a cache lookup or a queue push is now a MySQL row. That is the whole point of this fork: **one database to back up, host and monitor.**

### What changed in detail

- **Datalayer** — MongoDB collections replaced by TypeORM entities with explicit `snake_case` column mappings (`api/src/database/entities/*`, `api/src/billing/billing.entity.ts`, `api/src/webhook/webhook.entity.ts`).
- **Migrations** — plain SQL migrations, run with TypeORM; `synchronize` is always off.
- **Queue** — `BackgroundQueueModule` polls the `background_jobs` table and claims work with `locked_until`, so multiple Node workers can share it without Redis.
- **Locks** — `MysqlAdvisoryLockService` uses MySQL named locks for cron jobs and one-shot tasks.
- **Mongoose removed** — every `*.schema.ts` file and the `schema-paths` helpers are gone.
- **UTC timestamps** — `UtcTimestampSubscriber` writes `created_at` / `updated_at` from Node in UTC, so timestamps stay correct even when the MySQL server runs in a non-UTC time zone.
- **Admin module** — plan CRUD, per-user plan activation, user creation and admin-issued API keys (`/api/v1/admin/*`).
- **Bot verification is optional** — Cloudflare Turnstile is disabled when its keys are unset, on both the API and the web app.
- **Standalone web build** — `output: 'standalone'` with `images.unoptimized`, so the dashboard can be deployed to plain shared hosting without a native image binary.

---

## What is in this repository

| Path | What it is |
| --- | --- |
| `api/` | NestJS REST API, TypeORM, MySQL, FCM push, webhooks, billing |
| `web/` | Next.js dashboard (App Router, NextAuth) |
| `android/` | Kotlin Android app that sends and receives the SMS |
| `docker-compose.yaml` | MySQL + API + Web, nothing else |

## Features

- Send SMS and bulk SMS through REST (`POST /api/v1/gateway/send-sms`)
- Receive SMS, forwarded to the API, the dashboard and webhooks
- Multiple devices per account, each with its own SIMs and limits
- API keys with revoke / rename / delete, plus key-level device scoping
- Signed webhook subscriptions with retries and delivery history
- Plans with daily, monthly, bulk, device and webhook limits
- Email verification, password reset, Google sign-in
- Admin panel for plans, users and API keys
- Optional Polar billing and Cloudflare Turnstile

---

## Quick start

### Docker (recommended)

```bash
cp api/.env.example api/.env      # set MYSQL_* and JWT_SECRET at minimum
docker compose up --build
```

That starts **MySQL 8**, the **API** on `http://localhost:3001` and the **web dashboard** on `http://localhost:3000`. The API container runs the migrations before it boots.

### Manual

Requirements: **Node 24+**, **pnpm 9+**, **MySQL 8+**.

**API**

```bash
cd api
cp .env.example .env              # MYSQL_URL, JWT_SECRET, FIREBASE_*
pnpm install
pnpm db:migrate                   # build + run every SQL migration
pnpm start:dev
```

**Web**

```bash
cd web
cp .env.example .env.local        # NEXT_PUBLIC_API_BASE_URL, NEXTAUTH_*
pnpm install
pnpm dev
```

> `NEXT_PUBLIC_*` values are compiled into the browser bundle. Changing them in a server `.env` after a build has no effect — rebuild the web app.

### Database

The only database setting the API needs is:

```env
MYSQL_URL=mysql://user:password@host:3306/database
```

Migrations live in `api/src/database/migrations`:

```text
CreateUsersTable
CreateBackgroundJobsTable
CreateEmailCorrectionAttemptsTable
CreateAuthTables
CreateMailSupportNotificationsTables
CreateBillingAndWebhookTables
CreateGatewayTables
```

Run them with `pnpm db:migrate` (builds first) or `pnpm db:migrate:prod` (uses the existing `dist`).

---

## Send an SMS

```bash
curl -X POST "https://api.example.com/api/v1/gateway/send-sms" \
  -H "x-api-key: txb_your_api_key" \
  -H "Content-Type: application/json" \
  -d '{"recipients":["+8801700000000"],"message":"Hello from ecoTEXT"}'
```

The API pushes the message to the paired Android device with FCM; the phone sends it over the carrier network. Delivery reports and incoming SMS flow back through the same API and webhooks.

---

## Admin panel

Sign in, then open:

```text
https://your-dashboard.example.com/dashboard/admin
```

The admin area can:

- create, edit, activate and delete **plans** (limits and prices in cents)
- **assign or remove** a plan for any account
- **create accounts** with name, email, password, role and optional plan
- **issue an API key for any user** and see the full key once

Promote an account to admin:

```sql
UPDATE users SET role = 'ADMIN' WHERE email = 'you@example.com';
```

Then sign out and back in. The **Admin** link appears in the sidebar only for `ADMIN` accounts.

### Admin API

```text
GET    /api/v1/admin/plans
POST   /api/v1/admin/plans
PATCH  /api/v1/admin/plans/:id
DELETE /api/v1/admin/plans/:id

GET    /api/v1/admin/users
POST   /api/v1/admin/users
POST   /api/v1/admin/users/:id/api-keys
PUT    /api/v1/admin/users/:id/plan
```

Authenticate with the admin's own `x-api-key` or a bearer JWT.

---

## Architecture

```text
          ┌────────────┐        REST /api/v1        ┌──────────────┐
  your    │            │ ─────────────────────────► │   NestJS     │
  code ──►│  Android   │ ◄──── FCM push ─────────── │     API      │
          │   phone    │                            └──────┬───────┘
          └────────────┘                                   │
                │ SMS                                      │ TypeORM
                ▼                                          ▼
           carrier network                            ┌──────────────┐
                                                      │    MySQL 8   │
          ┌────────────┐        NextAuth / REST      │ jobs, locks, │
  user ──►│  Next.js   │ ─────────────────────────►  │ data, billing│
          │ dashboard  │                             └──────────────┘
          └────────────┘
```

No Redis between the API and the database, and no Mongo replica set to operate.

---

## Configuration

Essential API variables (`api/.env`):

| Variable | Purpose |
| --- | --- |
| `MYSQL_URL` | `mysql://user:pass@host:3306/db` — the only required datastore |
| `JWT_SECRET` | Signs dashboard and API tokens |
| `FIREBASE_*` | Service account used to push messages to the Android app |
| `MAIL_*` | Outgoing email for verification and password reset |
| `CLOUDFLARE_TURNSTILE_SECRET_KEY` | Leave empty to disable bot verification |
| `POLAR_*` | Optional billing |

Essential web variables (`web/.env.local`):

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | Public API base, e.g. `https://api.example.com/api/v1` |
| `NEXT_PUBLIC_SITE_URL` | Public dashboard URL |
| `NEXTAUTH_URL` / `NEXTAUTH_SECRET` | Session signing and callback URL |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Leave empty to hide the Turnstile widget |

---

## Compatibility with upstream textbee

The API surface and JSON response shapes are unchanged, so existing integrations, SDKs and the Android app work as-is. What changed is everything below the API: storage, queues and locks.

## License and attribution

This project is a fork of [textbee](https://github.com/textbee/textbee) by [Nuver Labs](https://nuverlabs.com), licensed under the **GNU Affero General Public License v3.0**. See [LICENSE](LICENSE). If you run a modified version as a network service, the AGPL requires you to publish the corresponding source.
