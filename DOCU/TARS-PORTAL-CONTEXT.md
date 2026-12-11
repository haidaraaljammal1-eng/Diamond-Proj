# TARS Portal Automation — project memory

## Validation @ `bb2f14b`

Branch: `feat/tars-portal-foundation` @ `bb2f14b` (includes `692ea0c` hardening + integration bootstrap). Worktree `.worktrees/validate-692ea0c` remains on `692ea0c`; stash/WIP untouched.

| Gate | Result |
|------|--------|
| **Tests (recorded)** | **190 pass / 2 skip** — TARS unit 86+2 skip, auth logout 7, integration 86, Playwright visual 11 |
| Backend `tsc` | **9 baseline errors** (identical vs `8c3a5ed` subset below) + **3 local WIP** (`scripts/tmp-pdf-debug-real.ts`, not TARS) |
| Frontend `tsc` | **2 baseline errors** (identical vs `8c3a5ed`) |
| ESLint TARS | **fixed** — was 1 unused `company` in `tars-portal-fines-admin.service.ts` (TARS-only; not on deploy base) |

### Baseline `tsc` diagnostics @ `8c3a5ed` vs `bb2f14b` (shared `node_modules`, same `npm run typecheck`)

**Backend — 9 matching lines (both trees):**

1. `scripts/pushover-live-event-smoke.ts(138,13)` TS2322 `VehicleWhereInput`
2. `scripts/pushover-live-event-smoke.ts(149,13)` TS2322 `VehicleWhereInput`
3. `scripts/pushover-live-event-smoke.ts(160,15)` TS2551 `model` → use `modelId`
4. `scripts/pushover-scheduler-reminders-smoke.ts(285,9)` TS2322 `VehicleWhereInput`
5. `scripts/pushover-scheduler-reminders-smoke.ts(289,9)` TS2322 `VehicleWhereInput`
6. `scripts/pushover-scheduler-reminders-smoke.ts(325,9)` TS2322 `VehicleWhereInput`
7. `scripts/pushover-scheduler-reminders-smoke.ts(332,9)` TS2322 `VehicleWhereInput`
8. `daily-operations-digest.delivery-state.ts(71,10)` TS18048 `h` possibly undefined
9. `daily-operations-digest.delivery-state.ts(71,19)` TS18048 `m` possibly undefined

**Backend — only on `8c3a5ed` (4), absent @ `bb2f14b`:** `tars.service.ts` TS2322/TS2345 (pre-portal TARS typings; not regressed by portal work).

**Frontend — 2 matching lines (both trees):**

1. `session-permissions.test.ts(184,7)` TS2353 `refreshToken` not in `SessionPermissionToken`
2. `session-permissions.test.ts(196,23)` TS2339 `refreshToken` on `SessionPermissionToken`

**Regression fix @ `bb2f14b`:** `integration-bootstrap` sets `TARS_PORTAL_ENABLED` + test base URL override; fines-ingest dead-port test uses allowlisted `http://127.0.0.1:9`.

## Next

Merge review only — no push until approved.