# TARS Portal Automation — project memory

## Branch

- `feat/tars-portal-foundation` — hardening slice after `25f3c3b` (B1–B5, S1–S3, S6–S7).

## Latest gates (local agent run)

| Check | Status |
|-------|--------|
| Targeted backend unit (outbox, portal-base-url, tars config/retry) | **9/9 PASS** |
| Integration (`haidara_test` / `TEST_DATABASE_URL`) | **NOT RUN** (no `TEST_DATABASE_URL` in agent env) |
| Playwright visual 11/11 re-run | **NOT RUN** (auth/SSE changes — run before merge) |
| Full `tsc` backend | **FAIL** baseline (`scripts/tmp-pdf-*`, pushover smokes — unrelated WIP) |
| Frontend `tsc` | **FAIL** baseline (`session-permissions.test.ts` — unrelated WIP) |

## Implemented (this slice)

- **B1:** `writeOutboxEventOnConflictDoNothing` + rental-link dedupe; integration `rental-link-reissue`.
- **B2:** Portal claim gates (global + per-account), mutation recheck; hourly egress job schedule in worker.
- **B3:** Pending delete cancels QUEUED/WAITING_INPUT CREATE; CANCEL_RENTAL when DID exists.
- **B4:** Lifecycle poll `TARS_LIFECYCLE_POLL_INTERVAL_MS` (30s) decoupled from fines; overlap guards.
- **B5:** Voluntary logout → single `revokeBackendSession` before `signOut`; E2E origin helpers retained in `auth.ts`.
- **S1/S2:** Dry-run allows login/fines/Salik read; no renter OTP request / ingest charges in dry-run.
- **S3:** Payload `portalBaseUrl` allowlist-only in non-production.
- **S6:** CREATE candidates include any historical RENTAL link; skip `rental_request_deleted` intent.
- **S7:** SSE client try/catch, single-flight connect, no token logging.

## Next

Run `test:integration:prepare` + full tars/pending-rental/road-liabilities suites and `npm run test:tars-visual-e2e` on `haidara_test`; then review (no push until approved).