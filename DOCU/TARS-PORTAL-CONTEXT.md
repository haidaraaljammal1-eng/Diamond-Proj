# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation`; integration `haidara_test`; P8 not started (Docker + full Playwright visual)

## P7 (done) — Contract portal ops + staff UX

| Area | Detail |
|------|--------|
| Worker flows | `create-rental` (OPEN → `WAITING_INPUT`, ATTACH + `RENTER_OTP`), `update` / `return` / `settle` / `cancel`; dry-run stops before final submit + masked evidence + `TARS_DRY_RUN` |
| Sync | `portal-job-operation.sync.ts` updates `TarsOperation` + `externalRentalDid` on job terminal; partial DID on OPEN pause |
| Staff API | `POST /contracts/:id/tars/renter-otp/{request,verify}`, `POST .../operations/:type/retry` (Idempotency-Key), enriched `GET .../tars` with `operationDetails` |
| Public OTP | Portal provider → `STAFF_ASSISTED` status (shape unchanged); signing gate still `TARS_PORTAL_REQUIRE_RENTER_OTP` |
| Cancel delete | `pending-rental-request-delete` enqueues `CANCEL_RENTAL` (no contract FK) when CREATE succeeded; blocks while CREATE job running |
| HTTP worker | `POST /api/v1/tars-worker/fines-cycle` for remote poller when API scheduler off |
| Frontend | Official inline keys (`createRental` / `returnRental` / `settleRental`); AR/EN strings; public `staffAssisted` copy |
| Tests | Unit mapper cross-source + distinct Salik; integration CREATE OPEN pause + P6 fines suite |

## P6 — Salik Excel + fines

Poller on API scheduler **and** `tars-worker` (DB or HTTP `/fines-cycle`). Sync errors without cursor advance.

## P5 — login + staff OTP handoff

## P4 — `tars-worker`

## Next (P8)

Docker + full Playwright visual suite; not started.