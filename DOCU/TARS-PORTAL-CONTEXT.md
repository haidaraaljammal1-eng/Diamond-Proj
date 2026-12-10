# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation`; integration `haidara_test`; P7 not started; Docker + full Playwright visual deferred to P8

## P6 (done) — Salik Excel + fines → `ingestRoadObservation`

| Area | Detail |
|------|--------|
| Fines module | `tars-portal/fines/` — exceljs parser (Dubai→UTC), mapper (stable `externalEventId`, junk plates → skip), ingest + sync state + `tars.unmatched_rows` notify; `OfficialApiFinesSource` stub |
| Worker | `flows/salik-trips.ts` (`PULL_SALIK`), `flows/tars-fines.ts` (`PULL_FINES`); fake portal `/salik-trips`, `/salik-export`, `/fines` |
| Poller | `tars-fines.cycle.ts` on API scheduler **and** `tars-worker/main.ts` when `SCHEDULER_ENABLED=false`; `TARS_FINES_PULL_INTERVAL_HOURS` default 6; REVIEW/CLOSED per-plate fines enqueue |
| Sync errors | `fines.sync-state.ts` — failed pulls set `lastErrorCode` without advancing `lastPulledAt`; partial ingest → `INGEST_PARTIAL_FAILURE` same rule |
| Staff API | `GET /integrations/tars/fines/status`, `POST /integrations/tars/fines/sync` (`TARS_OPERATE` / `TARS_MANAGE` + company access) |
| Frontend | Violations page `TarsFinesStatusChip` (AR/EN `RoadLiabilities.tarsSync`) |
| Tests | Unit parser/mapper/Dubai midnight; integration ingest (idempotent, CLOSED custody, sync error, worker pull) + `tars-fines-cycle` (enqueue with scheduler off) |

**P6 acceptance audit (post `aac6321`):** Two regressions fixed — worker-owned fines poller when API scheduler disabled; sync cursor held on pull/ingest failure. Financial dedupe remains `ingestRoadObservation` + stable Salik `externalEventId`; notify dedupe via `dedupeKeyPrefix`. No P7 work.

## P5 (done) — login + staff OTP handoff

Worker login, staff `/integrations/tars/*` sessions/OTP/accounts, frontend `modules/tars-session`.

## P4 (done) — `tars-worker`

Playwright worker, transports, fake portal, deploy artifacts.

## Next (P7)

Not started.