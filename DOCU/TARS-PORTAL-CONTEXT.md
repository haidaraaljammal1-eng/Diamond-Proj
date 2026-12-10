# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation`; integration `haidara_test`; P7 not started; Docker + full Playwright visual deferred to P8

## P6 (done) — Salik Excel + fines → `ingestRoadObservation`

| Area | Detail |
|------|--------|
| Fines module | `tars-portal/fines/` — exceljs parser (Dubai→UTC), mapper (stable `externalEventId`), ingest + sync state + `tars.unmatched_rows` notify; `OfficialApiFinesSource` stub |
| Worker | `flows/salik-trips.ts` (`PULL_SALIK`), `flows/tars-fines.ts` (`PULL_FINES`); fake portal `/salik-trips`, `/salik-export`, `/fines` |
| Poller | `tars-fines.cycle.ts` (`TARS_PORTAL_FINES_ENABLED`, `TARS_FINES_PULL_INTERVAL_HOURS` default 6); REVIEW/CLOSED per-plate fines enqueue |
| Staff API | `GET /integrations/tars/fines/status`, `POST /integrations/tars/fines/sync` |
| Frontend | Violations page `TarsFinesStatusChip` (AR/EN `RoadLiabilities.tarsSync`) |
| Tests | Unit parser/mapper; integration `tars-fines-ingest.integration.test.ts` (idempotent ingest + worker pull) |

## P5 (done) — login + staff OTP handoff

Worker login, staff `/integrations/tars/*` sessions/OTP/accounts, frontend `modules/tars-session`.

## P4 (done) — `tars-worker`

Playwright worker, transports, fake portal, deploy artifacts.

## Next (P7)

Not started.