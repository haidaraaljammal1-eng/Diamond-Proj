# TARS Portal Automation — project memory (P1)

## Goal

Drive RTA TARS (and later Salik) web portals via Playwright behind existing
`TarsProvider`, without changing Diamond contract lifecycle authority.

## Constraints

- Base branch: `deployment/contabo-unified-20261107` (never `main`).
- Feature branch: `feat/tars-portal-foundation`.
- No Prisma/migrations/routes/worker in P1.
- Portal selectors: `PLACEHOLDER_PENDING_SCREENSHOTS` until screenshots (P4+).
- Integration DB: `haidara_test` only.
- Secrets never in docs/git/logs.

## Architecture (planned)

- `TarsIntegrationService` → `TarsProvider` (today unconfigured).
- Portal mode (P3+): enqueue `TarsPortalJob`, worker on UAE egress.
- CREATE_RENTAL two-phase: OPEN at link issue, ATTACH_RENTER when customer/licence exist.
- Fines/Salik → `ingestRoadObservation` (P1 improves vehicle match).

## P1 completed (this phase)

| Area | Path |
|------|------|
| Plate parse | `APP/backend/src/modules/integrations/tars-portal/plate.ts` |
| Emirate export | `APP/backend/src/modules/vehicles/vehicle-plate.ts` (`EMIRATE_PREFIXES`) |
| Secondary match | `APP/backend/src/modules/road-liabilities/matching/vehicle-match.service.ts` |
| Portal config | `APP/backend/src/modules/integrations/tars-portal/tars-portal.config.ts` |
| Error codes | `.../tars-portal.errors.ts` |
| Env flags | `APP/backend/src/config/env.ts`, `.env.example`, `deploy/staging.env.example` |
| Docs | `DOCU/04-api-contracts/tars-portal-foundation.md` |

### Match precedence

1. `vehicleId` (explicit)
2. Exact `Vehicle.plateNumber` (legacy normalize), unless input is number-only and >1 fleet vehicle shares that number → ambiguous
3. Portal parse: CODE+NUMBER unique; number-only fleet-unique; emirate must not contradict
4. `externalVehicleRef` → `externalId` (ambiguous if >1 company)

Ambiguous → no `vehicleId`; ingestion stays UNMATCHED / non-chargeable.

### Config defaults (P1)

All portal flags off; dry-run default true; `isPortalActiveFor()` always false.

## Tests (P1)

- Unit: `tars-portal-plate.test.ts` (27 cases), `tars-portal-config.test.ts` (4) — pass
- Integration (`haidara_test`): `road-liabilities.test.ts` 16/16; `tars-integration.test.ts` 15/15
- Repo-wide lint / `fresh-database-baseline.test.ts`: **pre-existing on base** `8c3a5ed` (worktree audit 2026-12-09: lint ✖111; baseline 6 pass / 1 fail)

## P1 acceptance audit (2026-12-09)

- Commit range `8c3a5ed..f475489`: **15 files only**, all P1-scoped (no schema/migrations/routes).
- Ambiguous: `vehicleIdForAttribution=null`; `isChargeableRoadLiability` needs `MATCHED` + contract → **no chargeable outbox** (integration asserts UNMATCHED).
- Number-only exact-match collision fixed: bare numeric input ambiguous when any other vehicle shares the parsed number (regression in `road-liabilities` portal plate tests).

## Unresolved / risks

- Fleet-wide scan on secondary match (OK for small fleet; no DB index in P1).
- Same code+number in two emirates without emirate on input → ambiguous (safe).
- `externalId` collision across companies → ambiguous (behavior preserved from base).
- Category column ignored until portal semantics verified.

## Next (P2 — do not start here)

`TarsPortalAccount`, `TarsPortalJob`, permissions `tars.operate`/`tars.manage`, migration.