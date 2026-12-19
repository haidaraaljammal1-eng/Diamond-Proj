# Salik monitor — development handoff

The monitor is a read-only pilot in the existing Dubai Windows worker. It is disabled by default.
It does not settle charges, write a RoadLiability or start TARS contract operations.
There is no Android component. Keep real exports, credentials, device IDs and screenshots out of Git.

## Confirmed website DOM (Dec 2026)

Implementation lives in `APP/backend/src/tars-worker/salik/` (`selectors.ts`, `extract.ts`, `browser.ts`).

| Area | Origins / routes | Key selectors |
|------|------------------|---------------|
| Auth | `customers.salik.ae`, login `id.salik.ae`, dashboard `/ar/account/dashboard` | `#username`, `#password`, `.si-form input[type="submit"]`, identity `.top-bar .account-info` (match `رقم الحساب` to grant account), balance `span.blanceResult` |
| Toll trips | `/ar/account/trips#list`, tab `#list` | Form `#FormTrips`, ranges `#Range_7days` / `#Range_30Days`, `#TripeType` value `1`, `#ByAll`, `#total-items-count`, export `.content-1 .download-options a.btn-export` (text **Excel**), table `table.toll-trips-table` |
| Pending tolls | `/ar/account/trips#pending` | `#pendingtrips-container`, `table.trips-table-static`, pairs `tr.open` + `tr.table-drop` (skip `tr.international-plates` as its own record), `#pendingTripsLoadMore`, `.total-amount` |
| Parking | `/ar/account/trips#parking` | `#FormParkingTrips`, `#ParkingRange_7days` / `#ParkingRange_30Days`, `#ParkingTripeType` (`""` all, `121001` paid, `121002` unpaid), `#ParkingByAll`, filter button **تصنيف**, `#parkingTripsTable`, `#ParkingloadMore` |
| Violations | `/ar/account/violations#list` | `#FormViolationsSearch`, `#ShowPaid`, `#accountViolations`, loader `img.db-loader` — **no confirmed data row**; empty UI returns `violationsUnverified` / feed warning `UNVERIFIED` |

Never hardcode dynamic login query strings; follow redirects. Website inactivity logout uses bounded re-login; `STAFF_NEEDED` on captcha/OTP. Account mismatch invalidates the batch.

## Trip windows (server-authoritative)

`begin` returns `tripRangeDays` from `resolveTripRangeDays()` (`read-model.ts`):

- **30 days** — empty trip snapshot (initial backfill) or first successful read each Dubai calendar day (`meta.tripsReconcileDay`).
- **7 days** — incremental refresh after same-day reconciliation succeeded.

Worker applies the same range to toll Excel export and parking filter. `finish` validates export span (6–7 or 29–31 days) and records `tripsReconcileDay` after a clean 30-day export.

Pending tolls always load all outstanding rows (load-more bounded). Violations: account-wide search without plate filters; unverified layout → `UNVERIFIED`.

Scheduling (Dubai): UNIQUE even hours, ELITE odd; one company per hour via `slot()` + grant code; `begin` minutes 0–55 UTC; stale `READING` reclaim; advisory lock `salik.read`. **No** backend cron — worker `pollSalik` on device health. **Missed hours** while worker offline are not replayed (documented gap).

## Acceptance audit (code + tests, not live portal)

| # | Requirement | Verdict | Evidence |
|---|-------------|---------|----------|
| 1 | Hourly UNIQUE/ELITE alternation, no concurrent accounts, stale reclaim | **PASS** | `read-model.slot`, `service.begin` slot/lease/advisory lock; integration isolation test; `salik-regression` reclaim |
| 2 | 30d backfill / 7d refresh / daily 30d reconcile / all pending | **PASS** (post-audit) | `resolveTripRangeDays`, `begin.tripRangeDays`, `browser` range; `extractPendingTolls` load-all; integration `tripRangeDays===30` on empty DB |
| 3 | Company isolation | **PASS** | `SALIK_READ_GRANTS`, `salikCompanies`, per-`companyId` browser context, `list()` RBAC, notice keys per `accountId` |
| 4 | Parking completeness, payment rows, dedupe, load-more stop | **PARTIAL** | DOM extract + unit rows; load-more fixture test; live scale unverified |
| 5 | Excel count mismatch, preserve snapshot | **PASS** | `prepare` warning + `mergeRead`; `salik-regression` 255/256 |
| 6 | Notifications, Pushover, dedupe, deadlines | **PARTIAL** | `notificationService.send` + `salik_notice_keys` (+ `deadline:` refs); Pushover via shared provider only — **no** date-based “approaching deadline” math |
| 7 | Staff UI ELITE/UNIQUE | **PARTIAL** | `SalikPanel` + synthetic fixture test; **no** Playwright screenshot of panel; mobile layout manual |
| 8 | Session / wrong account / challenges | **PASS** (fixtures) | `browser-dom` mismatch + `STAFF_NEEDED` path; credentials in-memory only on worker |
| 9 | Salik must not block TARS | **PASS** | `windows.ts` TARS `claim` only when `status.job==="IDLE"`; Salik after TARS same tick |
| 10 | Read-only + UNVERIFIED violations | **PASS** | No pay/recharge selectors; `violationsUnverified` → `UNVERIFIED` feed |

### Genuinely missing (not regressions)

- Missed-slot catch-up after prolonged worker outage.
- Calendar parsing for “recharge before” Pushover alerts (dedupe keys exist; no time-threshold filter).
- Live violation row/export schema.
- Dedicated Salik panel visual E2E snapshots.

## Apply and verify offline

From `APP/backend` (clean tree without local `scripts/tmp-pdf-*.ts` WIP for `npm run build`):

```bash
node --import tsx --test tests/unit/salik-monitor.test.ts tests/unit/salik-regression.test.ts tests/unit/salik-tick.test.ts tests/salik/scope.test.ts tests/salik/browser-dom.test.ts
node --import tsx --import tests/helpers/integration-bootstrap.ts --test tests/integration/salik-read-pipeline.integration.test.ts  # RUN_INTEGRATION + haidara_test
npm run test:uae-packaged  # DIAMOND_TEST_PAYLOAD → dev payload without acceptance-only
```

Frontend: `npm run typecheck`, `node --test src/modules/tars-session/salik-panel.fixture.test.ts`, `npm run build`.

Playwright DOM tests: `PLAYWRIGHT_BROWSERS_PATH=<dev-payload>/browsers`.

## Gates for a supervised pilot

Unchanged: `SALIK_READ_ENABLED=false`, `LIVE_READ_ONLY`, grants, office IP, encrypted credentials.

## Runtime

- `finish` decodes BIFF8, compares rows to `#total-items-count`, `COUNT_MISMATCH` keeps prior trips via `mergeRead`.
- Parking **رقم العملية** = `ref`; fils; `paid + due === amount`.
- Staff: `GET /integrations/tars/salik`.

Do not enable live Salik reads until portal owner authorizes the pilot and violations coverage is verified on office dry-run.