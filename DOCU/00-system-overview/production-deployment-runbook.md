# Production deployment runbook (unified ERP v1)

Release candidate branch: `release/production-v1`.  
This guide covers a **fresh** installation on a disposable or new production host. It does not upgrade an existing `haidara` database in place.

## 1. Prerequisites

- Ubuntu 24.04 LTS (x86-64), Docker Engine, Compose v2.
- Separate **UAE Windows worker** host for TARS portal + Salik read (when enabled).
- Optional OCR: host directories for Paddle/Tesseract weights (`DOCUMENT-ENGINE/INSTALLATION.md`).
- Secrets in `deploy/.env`, `deploy/production.env` (from `production.env.example`) — never commit.

## 2. Fresh database initialization

Use a **new** database name (for example `diamond_production`).  
**Never** run the baseline script against `haidara`, `haidara_test`, or `diamond_fresh_trial`.

From `APP/backend` on the release commit:

```bash
export DATABASE_URL=postgresql://diamond:<password>@127.0.0.1:5432/diamond_production
export DIAMOND_FRESH_DATABASE_CONFIRM=diamond_production
node scripts/fresh-database-baseline.mjs
npx prisma migrate deploy
SEED_DEV_ADMIN=false NODE_ENV=production npm run db:seed
```

Do **not** run `npm run dev:bootstrap` or `npm run db:seed:demo` on production.

**Verify after seed**

- `operating_companies`: exactly **UNIQUE** and **ELITE** with approved legal names.
- Permissions catalog + `system_admin` role grants (no demo fleet).
- Notification definitions and integration catalog rows present.
- Finance / contract / TARS / Salik Prisma tables exist (migrations through Salik read migration).

### First administrator

Production seed does **not** create a login user when `SEED_DEV_ADMIN=false`.  
When `users.count === 0` after production seed, run once on the API host:

```bash
NODE_ENV=production SEED_DEV_ADMIN=false \
INITIAL_ADMIN_EMAIL=ops@your-domain.example \
INITIAL_ADMIN_PASSWORD='<min-12-chars>' \
INITIAL_ADMIN_NAME='Operations Lead' \
npx tsx scripts/create-initial-system-admin.ts
```

The script refuses if any user exists, if `SEED_DEV_ADMIN=true`, or if `NODE_ENV` is not `production`.  
For staging-only smoke tests, `SEED_DEV_ADMIN=true` with strong one-time passwords is allowed in `staging.env` — not on production.

## 3. Application stack (Compose)

From `deploy/`:

```bash
cp .env.example .env
cp production.env.example production.env
# Edit secrets, STAGING_PUBLIC_ORIGIN / NEXT_PUBLIC_API_URL for your host.

docker compose -f docker-compose.staging.yml build
docker compose -f docker-compose.staging.yml --profile migrate run --rm migrate
docker compose -f docker-compose.staging.yml up -d backend frontend
```

- **HTTPS / single origin:** set `STAGING_PUBLIC_ORIGIN` to the public URL, `COOKIE_SECURE=true`, rebuild frontend with `NEXT_PUBLIC_API_URL=http://backend:3000` and `NEXT_PUBLIC_API_PROXY=true` so browsers call `/backend-api/...` only (`DOCU/00-system-overview/linux-staging.md`).
- **Scheduler:** one backend replica with `SCHEDULER_ENABLED=true`.
- **Salik / TARS:** remain disabled in `production.env` until the UAE worker and grants are verified.

## 4. OCR sidecars (optional)

Document engines are **not** part of the default staging compose.

```bash
# deploy/.env: PASSPORT_PADDLE_HOST_DIR=/path/to/paddle-home
docker compose -f docker-compose.staging.yml -f docker-compose.document-engines.yml --profile ocr up -d passport-ocr license-ocr
```

Set `PASSPORT_NUMBER_API_URL` and `UAE_DRIVING_LICENSE_API_URL` to the internal service URLs. Keep orchestrate flags `false` in the backend container.

Images: `DOCUMENT-ENGINE/PASSPORT/Dockerfile`, `DOCUMENT-ENGINE/LICENSE/Dockerfile`.

## 5. UAE worker (TARS + Salik)

1. Build worker image from `APP/backend` (`npm run build:worker`, worker Dockerfile target if used).
2. Copy `deploy/tars-worker.env.example` → `tars-worker.env` on the UAE host.
3. `docker compose --env-file tars-worker.env -f docker-compose.tars-worker.yml --profile remote-uae up -d`
4. API host nginx: restrict `POST /api/v1/tars-worker/*` to UAE egress IP (see comments in `docker-compose.tars-worker.yml`).
5. Enable portal flags on API **only after** dry-run checks: `TARS_PORTAL_ENABLED`, fines flags, `TARS_UAE_DEVICES` JSON on API; worker uses HTTP transport + shared API key.

## 6. ELITE-only Salik pilot

Order of activation (supervised):

1. `SALIK_READ_ENABLED=false` through full API + worker deploy.
2. Configure encrypted Salik credentials in staff UI (ELITE account only).
3. Set `SALIK_READ_GRANTS` on API and worker (office IP, device prefix, `companyId` for ELITE, `LIVE_READ_ONLY`).
4. Enable `SALIK_READ_ENABLED=true` on API; mirror on worker.
5. Monitor staff Salik panel and Pushover dedupe; keep `TARS_PORTAL_DRY_RUN` until portal fines are validated.

See `DOCU/04-api-contracts/salik-read.md`.

## 7. External service activation order

1. Core ERP (auth, fleet, contracts, finance) — integrations off.
2. Stripe (`PAYMENT_PROVIDER=stripe`) after webhook endpoint and secrets verified.
3. GPS provider credentials (`GPS_ENABLED=true`) when vendor contract exists.
4. WhatsApp provider (`WHATSAPP_PROVIDER=WHAPI` for the shared ELITE/UNIQUE office inbox, or UltraMsg / Meta) — tokens stay server-only. Apply migration `20261221090000_whatsapp_connection_suspension` before enabling send. The API image includes `ffmpeg` for voice-note conversion (`WHATSAPP_FFMPEG_PATH` overrides the binary). On Linux, `ffmpeg -version` must succeed inside the API container before voice notes are enabled.
5. Pushover (`PUSHOVER_ENABLED=true`) after staff keys stored server-side.
6. OCR sidecars (public rental license/passport).
7. UAE worker + TARS portal (dry-run → live).
8. Salik read pilot (ELITE grants last).

## 8. Backup and restore

- **PostgreSQL:** nightly `pg_dump -Fc` of `diamond_production`; store off-host; test restore on a throwaway instance quarterly.
- **Uploads volume:** `/app/uploads` (vehicles, WhatsApp media, TARS evidence) — filesystem snapshot or rsync with DB backup timestamp.
- **Secrets:** recover from vault; rotate JWT/cookie secrets invalidates sessions.

## 9. Rollback

- Keep previous backend/frontend images tagged (`diamond-backend:previous`, `diamond-frontend:previous`).
- Roll back containers first; **only** roll back database if migrations are backward-compatible (prefer forward-fix).
- Disable external integrations immediately (`SALIK_READ_ENABLED`, `TARS_PORTAL_ENABLED`, Stripe webhook) before schema rollback attempts.

## 10. Post-deploy verification

```bash
curl -fsS https://<host>/backend-api/health/ready
```

Run smoke: staff login, vehicle list, contract read-only path, finance KPI load (no demo data).  
Re-run targeted test packs from the release verification log stored with the RC build.

### WhatsApp live validation (after deploy, not part of local RC)

Local mocks do not prove live delivery. After a supervised deploy:

1. Confirm `PUBLIC_BACKEND_URL` is public HTTPS and the Diamond Whapi callback is the only hook Diamond manages.
2. Save the office channel, then read settings back. Distinguish configured, verified, first authenticated webhook, operational, and suspended.
3. Send one staff text, one image, and one voice note to a controlled test recipient. Confirm provider id, SENT/DELIVERED, and no duplicate on retry.
4. Suspend by a failed replacement in staging only; confirm health refresh does not resume sending. Resume explicitly.
5. Confirm media older than seven days from the message `createdAt` loses its local file and keeps the message row. A retry must not extend that deadline.
6. Bootstrap (`POST /whatsapp/connection/bootstrap`) must fail closed when webhook verification fails and must leave the previous channel suspended. Do not treat HTTP success from Whapi settings as delivery.
7. Confirm a staff user without customer visibility cannot see WhatsApp customer-context contracts, and that a visible customer does not show contracts absent from `GET /contracts` for that user.