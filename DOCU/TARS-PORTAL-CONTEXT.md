# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation`; integration `haidara_test`; **not production-ready** (placeholders, no live RTA/TARS portal, P8 Docker/Playwright incomplete)

## P7 (done) — Contract portal ops + staff UX

| Area | Detail |
|------|--------|
| Worker flows | `create-rental` (OPEN → `WAITING_INPUT`, ATTACH + `RENTER_OTP`), `update` / `return` / `settle` / `cancel`; dry-run stops before final submit + masked evidence + `TARS_DRY_RUN` |
| Sync | `portal-job-operation.sync.ts` updates `TarsOperation` + `externalRentalDid` on job terminal; partial DID on OPEN pause |
| Staff API | `POST /contracts/:id/tars/renter-otp/{request,verify}`, `POST .../operations/:type/retry` (Idempotency-Key), enriched `GET .../tars` with `operationDetails`, `GET .../tars/stream` (SSE `tars.contract`), `GET /integrations/tars/evidence/:evidenceKey` |
| Public OTP | Portal provider → `STAFF_ASSISTED` status (shape unchanged); signing gate still `TARS_PORTAL_REQUIRE_RENTER_OTP` |
| Cancel delete | `pending-rental-request-delete` enqueues `CANCEL_RENTAL` (no contract FK) when CREATE succeeded; blocks while CREATE job running |
| HTTP worker | `POST /api/v1/tars-worker/lifecycle-cycle` + `fines-cycle` when API `SCHEDULER_ENABLED=false`; worker process polls both via HTTP transport (no direct DB on remote mode) |
| Frontend | Drawer: official ops + `operationDetails`, renter OTP dialog, retry/evidence (RBAC), 5s polling + SSE refresh; inline keys unchanged |
| Dedupe | Salik vs TARS violations stay separate; **same RTA ticket** ingested via `TARS` then `RTA` `sourceKey` is blocked by `roadChargeReferenceRegistry` (one liability). Per-source `(sourceKey, externalEventId)` idempotent |
| Verification (P7 acceptance) | See table below — rerun on `haidara_test` with `test:integration:prepare` per file |
| Tests | Cross-source + RTA registry, dry-run OPEN/ATTACH OTP, RETURN/SETTLE cycle, CANCEL_RENTAL on delete, evidence RBAC, HTTP transport isolation, worker HTTP cycles, queue stale recovery, renter OTP single-use, frontend `tars-status.test.ts` |
| Blockers | Real portal selectors unverified; Playwright visual + Docker smoke deferred to **P8**; HTTP worker poll-only (no DB) — browser job execution still needs DB transport or future API |

## P6 — Salik Excel + fines

Poller on API scheduler **and** `tars-worker` (DB or HTTP `/fines-cycle`). Sync errors without cursor advance.

## P5 — login + staff OTP handoff

## P4 — `tars-worker`

## P7 verification matrix

Commits: `503f6e5` (P7 UX/SSE) → `667f430` (acceptance gaps + dry-run `evidenceKey` on `fail`). Run: `npm run test:integration:prepare` then **one integration file per** `npx tsx --import ./tests/helpers/integration-bootstrap.ts --test <file>` (parallel multi-file runs flake).

| Check | Suite | Result (haidara_test) |
|-------|--------|------------------------|
| TARS+RTA same ticket | `tars-cross-source-ingest.integration.test.ts` | PASS |
| ELECTRONIC/CASH + OPEN→ATTACH | `tars-lifecycle-cycle.integration.test.ts` | PASS |
| RETURN / SETTLE | `tars-lifecycle-cycle.integration.test.ts` | PASS |
| CANCEL_RENTAL | `pending-rental-request-delete.test.ts` | PASS |
| Crash / stale RUNNING | `tars-portal-queue.integration.test.ts` | PASS |
| Retry idempotency replay | `tars-integration.integration.test.ts` | **FAIL (baseline)** — `seedClosedContract` → fake payment confirm **403** |
| Portal job dedupe | `tars-portal-queue.integration.test.ts` | PASS |
| Dry-run (+ OTP path) | `tars-portal-create-rental.integration.test.ts` | PASS |
| Evidence auth | `tars-portal-evidence-auth.integration.test.ts` | PASS |
| Remote HTTP cycles | `tars-worker.integration.test.ts` | PASS |
| HTTP worker no Prisma import | `tars-http-transport-isolation.test.ts` | PASS |
| Frontend TARS status | `frontend` `tars-status.test.ts` | PASS (27) |
| Backend / frontend typecheck | `npm run typecheck` | PASS |
| Docker smoke | — | SKIP (P8) |
| Playwright visual | `e2e/tars-status.visual.spec.ts` | SKIP (P8) |

## Next (P8)

Docker smoke + full Playwright `e2e/tars-status.visual.spec.ts` CI; not started.