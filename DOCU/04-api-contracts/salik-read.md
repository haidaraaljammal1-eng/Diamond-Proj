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

Scheduling (Dubai): UNIQUE even hours, ELITE odd; one company per two hours. Worker reads use **7-day** trip/parking windows per sync; server `prepare` enforces export span; initial backfill policy remains **30 days** when extended reads are enabled later. Pending: all outstanding. Violations: account-wide search without plate filters when implemented.

## Apply and verify offline

Use worktree branch `integration/salik-read-apply`. From `APP/backend`:

- `npx prisma validate` and `npx prisma generate`
- `npm run typecheck` and `npm run build`
- Salik tests (no live portal; Playwright uses `PLAYWRIGHT_BROWSERS_PATH` → dev package `payload/browsers` when present):

```bash
node --import tsx --test tests/unit/salik-monitor.test.ts tests/unit/salik-regression.test.ts tests/unit/salik-tick.test.ts tests/salik/scope.test.ts tests/salik/browser-dom.test.ts
```

- With `RUN_INTEGRATION=true`, `TEST_DATABASE_URL` on `127.0.0.1/haidara_test`, and `tests/helpers/integration-bootstrap.ts`:

```bash
node --import tsx --import tests/helpers/integration-bootstrap.ts --test tests/integration/salik-read-pipeline.integration.test.ts
```

- DEMO packaged smoke: `node uae/build.cjs <out> <NODE-LICENSE>` (no `--acceptance`), then `npm run test:uae-packaged` with `DIAMOND_TEST_PAYLOAD` → `payload/`.
- Frontend: typecheck, lint, build (integrations Salik panel unchanged RBAC).

**Test evidence (local, Dec 2026):** 25 Salik unit/scope/DOM tests pass with routed HTML fixtures (`tests/fixtures/salik-portal/`, `tests/salik/browser-dom.test.ts`) covering identity, mismatch, pending pairs + outstanding total, parking paid/unpaid fils, violations unverified. Integration pipeline tests pass on `haidara_test`. Packaged DEMO pass with `health().ok === 9` at `34f2a50`.

## Gates for a supervised pilot

Unchanged: `SALIK_READ_ENABLED=false`, `LIVE_READ_ONLY` device, `salikCompanies` + `SALIK_READ_GRANTS`, office IP, encrypted portal credentials, no logging of secrets or bodies.

## Runtime

- `POST /api/v1/tars-worker/salik/begin` minutes 0–55 UTC hour; `finish` decodes BIFF8 export via `scripts/salik-xls.py`, compares unique rows to `#total-items-count`, keeps prior snapshot on `COUNT_MISMATCH`.
- `violationsUnverified` → snapshot feed warning `UNVERIFIED` (not zero proof).
- Parking **رقم العملية** is stable `ref`; fils on server; `paid + due === amount`.
- Staff UI: `GET /integrations/tars/salik` per ELITE/UNIQUE; notifications deduped via `salik_notice_keys`.

## Live-validation gaps (pilot readiness)

| Feature | Dev readiness | Live pilot |
|---------|---------------|------------|
| Auth + identity | PASS (fixtures + selectors) | PARTIAL — captcha/OTP, session timeout |
| Toll trips + Excel | PASS (parser + count check) | PARTIAL — 255 vs 256 reconciliation on real export |
| Pending tolls | PASS (fixtures) | PARTIAL — load-more at scale, intl plates |
| Parking | PASS (fixtures, partial pay) | PARTIAL — load-more, filter permutations |
| Violations | PARTIAL (unverified only) | FAIL — no observed row/export schema |

Do not enable live Salik reads until portal owner authorizes the pilot and violations coverage is verified on office dry-run.