# Salik monitor — development handoff

The monitor is a read-only pilot in the existing Dubai Windows worker. It is disabled by default.
It does not settle charges, write a RoadLiability or start TARS contract operations.
Phase 15C financial ingest is a separate flag, `SALIK_FINANCIAL_INGEST_ENABLED=false`. When enabled, verified fresh feeds write canonical Salik events and `SALIK_MONITOR` observations. Phase 15D attachment is a second flag, `SALIK_FINANCIAL_ATTACH_ENABLED=false`.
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

## Scheduling and recovery (Dubai / Asia)

UNIQUE even hours, ELITE odd; one company per hour via `slot()` + grant code; `begin` minutes 0–55 UTC; advisory lock `salik.read`. No backend cron — worker `pollSalik` on device health.

**Missed slots:** if the worker was offline, `salikBeginAllowed` (`slot-recovery.ts`) permits **one coalesced** read when `read.slot < currentHour` (still subject to grant company, lease, and lock). `begin.catchUp` flags this in the permit. Completed reads for the current hour are not duplicated.

**Stale `READING`:** expired lease + reclaim path unchanged; same-hour stuck `READING` reclaim when `expiresAt` passed.

## TARS priority (non-blocking Salik)

`windows.ts` runs `pollSalik` as a background promise (`salikTask`). TARS `claim` is attempted when the browser is idle **or** during `SALIK_READ`. A claimed interactive job **aborts** the in-flight Salik read (`AbortController`), awaits `salikTask`, then runs TARS with lease ownership preserved. `tick.ts` always posts `finish` with `failed: true` when aborted after `begin`, releasing the Salik lease.

## Pending toll deadlines (Pushover + in-app)

`deadlines.ts` parses Arabic portal recharge text in **Asia/Dubai**, evaluates remaining time at `finish`, and inserts dedupe keys `deadline:48h:{ref}` / `deadline:24h:{ref}` per account. Notifications use `notificationService.send` (shared Pushover path). Paid rows (`due === 0`) and past deadlines are skipped. Late discovery only alerts for thresholds still in window; payment reconciliation does not assume paid without backend row state.

## Acceptance audit (code + tests, not live portal)

| # | Requirement | Verdict | Evidence |
|---|-------------|---------|----------|
| 1 | Hourly UNIQUE/ELITE alternation, no concurrent accounts, stale reclaim | **PASS** | `read-model.slot`, `service.begin`; integration isolation + reclaim tests |
| 2 | Missed-slot coalesced catch-up | **PASS** | `slot-recovery.ts`, integration `missed Dubai slot coalesces` |
| 3 | 30d backfill / 7d refresh / daily 30d reconcile / all pending | **PASS** | `resolveTripRangeDays`, `begin.tripRangeDays`, `extractPendingTolls` |
| 4 | Company isolation | **PASS** | `SALIK_READ_GRANTS`, per-company browser context, notice keys per `accountId` |
| 5 | Parking completeness, payment rows, dedupe, load-more stop | **PARTIAL** | DOM extract + unit rows; load-more fixture; live scale unverified |
| 6 | Notifications, Pushover, dedupe, 48h/24h deadlines | **PASS** (synthetic) | `deadlines.ts`, integration `deadline:48h` dedupe; unit `salik-deadlines.test.ts` |
| 7 | Staff UI ELITE/UNIQUE | **PASS** (visual E2E) | Segmented ELITE/UNIQUE tabs, KPI summary, feed counts, desktop tables, mobile cards. `e2e/salik-monitor.visual.spec.ts` + PNG baselines; mocked `GET …/salik` |
| 8 | Session / wrong account / challenges | **PASS** (fixtures) | `browser-dom` mismatch + `STAFF_NEEDED` |
| 9 | Salik must not block TARS | **PASS** | `windows.ts` preempt + background `salikTask`; `salik-tick-preempt.test.ts` |
| 10 | Read-only + UNVERIFIED violations | **PASS** | `violationsUnverified`; panel shows `salik-unverified` not empty |

### Live-only gaps

- Violation row/export DOM schema on production portal.
- Parking/toll volume at full fleet scale.
- Real Pushover delivery and deadline timing against live portal clock skew.

## Per-feed diagnostics (Phase 9)

Workers may send optional `diagnostics[]` on `POST /salik/finish` (allowlisted `feed`, `stage`, `errorCode`, counts, export flags only). The API merges sanitized rows into `snapshot.meta.diagnostics`, returns `feedAvailability` on `GET /integrations/tars/salik`, and records the same payload on `salik.read.finish` audit metadata (including dry runs). Older workers without `diagnostics` remain compatible.

Pending portal totals use labeled Arabic text (for example `إجمالي المبلغ المستحق: 63.00`) via `parseLabeledOutstandingTotal` — plain `money()` on the whole node caused `BAD_MONEY` and dropped the entire pending feed.

## Apply and verify offline

From `APP/backend`:

```bash
node --import tsx --test tests/unit/salik-deadlines.test.ts tests/unit/salik-slot-recovery.test.ts tests/unit/salik-tick-preempt.test.ts tests/unit/salik-monitor.test.ts tests/unit/salik-regression.test.ts tests/unit/salik-tick.test.ts tests/salik/scope.test.ts tests/salik/browser-dom.test.ts
node --import tsx --import tests/helpers/integration-bootstrap.ts --test tests/integration/salik-read-pipeline.integration.test.ts  # RUN_INTEGRATION + haidara_test
npm run test:uae-packaged  # DIAMOND_TEST_PAYLOAD → dev payload without acceptance-only
```

Staff panel: equal ELITE/UNIQUE segmented switch; compact balance, last successful Dubai sync, read status and pending outstanding. A claimed `OK` sync is shown as partial unless the snapshot includes a balance and every feed is present. Feed tabs show counts (`—` for `UNVERIFIED` or empty `COUNT_MISMATCH`). Cached search (plate / reference / location), payment / vehicle / date filters, sort, column visibility and 5/10/20/50 paging operate only on the loaded snapshot — they never trigger a Salik portal read. Default page size is 10. Desktop tables from 1024px; transaction cards below 1024px with expandable details. Parking duration is shown as the captured source value. Feed totals use section-specific labels (pending outstanding, parking outstanding, toll charges). Mobile toll history shows `amount` (including zero-cost crossings), not `due`. Parking duration is shown exactly as captured from the portal. Filtered totals are labelled separately from section totals; unverified feeds never show a fabricated total. Presentation preferences persist in `diamond.salik.presentation.v1`. Stale/failed reads keep the last valid snapshot.

Frontend: `npm run typecheck`, `node --test src/modules/tars-session/salik-panel.fixture.test.ts src/modules/tars-session/salik-panel-query.test.ts`, `npm run build`, then with backend `:3002` + frontend `:3100` and an isolated seeded login:  
`npx playwright test e2e/salik-monitor.visual.spec.ts --project salik-visual-desktop` (snapshots under `e2e/salik-monitor.visual.spec.ts-snapshots/`). Layout review covers 360 / 390 / 768 / 1024 / 1366 / 1920.

Acceptance worker (one step, fresh out dir, worksheet `init` via `evidence.cjs` — do not reuse staged payload):

```bash
node uae/build.cjs uae-out-acceptance-<tag> <licenses/node.txt> --acceptance
```

Verify `payload/acceptance-only`, `payload/build.json` (`acceptanceOnly: true`, engine hash), top-level `SHA256SUMS`, and `gate.cjs` HTTPS + `LIVE_READ_ONLY`/`DISCOVERY` only.

Playwright DOM tests: `PLAYWRIGHT_BROWSERS_PATH=<dev-payload>/browsers`.

## Gates for a supervised pilot

Unchanged: `SALIK_READ_ENABLED=false`, `LIVE_READ_ONLY`, grants, office IP, encrypted credentials.

## Runtime

- `finish` decodes BIFF8, compares rows to `#total-items-count`, `COUNT_MISMATCH` keeps prior trips via `mergeRead`.
- Parking **رقم العملية** = `ref`; fils; `paid + due === amount`.
- Staff: `GET /integrations/tars/salik`. The staff workspace is documented in [integrations-tars.md](../05-pages/integrations-tars.md).

## Phase 15C ingest gate

`finish` still stores the monitor snapshot. After a non-dry, non-failed persist it may call financial ingest. Ingest reads the fresh payload only. Independently verified feeds inside `PARTIAL` may enter. `COUNT_MISMATCH`, stale (>3h), missing, warned, dry-run, failed, and violations do not. Account/company mismatch rejects the whole batch. Details: [TARS-PORTAL-CONTEXT.md](../TARS-PORTAL-CONTEXT.md).

## Phase 15D financial attachment

When ingest and `SALIK_FINANCIAL_ATTACH_ENABLED=true`, eligible events promote to existing road liabilities after ingest, with background recovery. Attachment stays off unless both flags, `financialEffectiveAt`, positive official amount, matched custody, and no blocking exception are present. Date-only parking never uses Dubai midnight as custody evidence. Details: [TARS-PORTAL-CONTEXT.md](../TARS-PORTAL-CONTEXT.md).

If `finish` persists a successful snapshot and the process stops before ingest completes, the next begin and the background runner re-ingest that stored snapshot. Recovery uses `lastSuccessAt` as `now` so a delayed retry is not treated as stale. Attach recovery takes `UNATTACHED` first, then reserves slots for `DEFERRED` and `BLOCKED` so older recovery cannot starve.

Do not enable live Salik reads until portal owner authorizes the pilot and violations coverage is verified on office dry-run.