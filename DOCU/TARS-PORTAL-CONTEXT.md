# TARS Portal Automation — project memory

## Status: **DEVELOPMENT PAUSED — PENDING REAL PORTAL STUDY**

Branch `feat/tars-portal-foundation`. Fake portal / `haidara_test` only for what was run. **Not production-ready.** Live RTA portal behavior, selectors, and timing are **unverified**.

## Verified on fake portal (do not re-claim after pause without re-run)

| Item | Result | Commit context |
|------|--------|----------------|
| Playwright visual E2E | **11/11** (`playwrightExit: 0`) | `abf08a7` (webpack `127.0.0.1`, egress seed) |
| `tars-worker.integration.test.ts` | **6/6** (`RUN_INTEGRATION`, egress seed in `before`) | `abf08a7` / re-run @ `df74c66` era |
| Backend `tsc` (no local tmp-pdf scripts) | **9** errors = repo baseline | not TARS |
| Frontend `tsc` / `build` | **2** errors = `session-permissions.test.ts` baseline | not TARS |
| Prior integration slices | per `b93c870` notes (tars-integration **15/15**, unit **92/1 skip**, etc.) | isolated `haidara_test` |

## **Not verified** (outstanding blockers)

| Item | State |
|------|--------|
| Docker HTTP worker image + `tars-worker-docker-smoke.mjs` | **Incomplete** — daemon later available; multi-stage build started (large Playwright base pull + `npm ci`); **no successful smoke log**, image not confirmed |
| Real RTA/TARS portal | No live access; placeholder selectors; OTP/timing/API parity **unknown** |
| Production egress / UAE host | Compose/runbook only; not exercised end-to-end |
| Backend/frontend release `build` | Blocked by **pre-existing** baseline `tsc` errors |

## Assumptions requiring real portal study

- Official DOM selectors, mutation/detection after submit, Salik/fines ingest shapes.
- CREATE vs OTP ordering (see `TARS_CREATE_RENTAL_CHECKPOINT_PENDING_STAGING_VERIFICATION` in API docs).
- Whether Diamond job queue + HTTP worker contract matches RTA operational constraints.

## Safe local artifacts (not in git)

Stash `stash@{0}` `p8-all-wip-before-history-rewrite` retained. Untracked: tmp-pdf scripts, `.next-tars-*`, Playwright `test-results/`, `docker-worker-build.log`, document-engine Dockerfiles — **exclude from commits**.

## Checkpoint

Pause checkpoint commit records doc + frontend `tsconfig` exclude for `.next-tars-visual-e2e` types only. Code truth remains `abf08a7` TARS fixes + prior branch commits.

## Phase 15B — integer fils and Salik parking

Worktree `.worktrees/phase15-salik-financial`, branch `phase15/salik-financial-integration`, based on Phase 14.2 `9f53293654616cd1bbad69bbf340abb31a630083`. No automatic Salik ingestion, no historical Salik backfill, no live portal or payment calls.

Road-liability amounts, customer charges, reconciliation, road/recon/post-close payments, unified invoices, finance ledger, and archive AED columns store integer fils. Rental `agreedAmount`, renewal `additionalAmount`, maintenance cost, and manual expenses stay whole AED and convert only at invoice, ledger, archive, and Stripe boundaries. Stripe minor units are fils; road fils are never multiplied by 100 again.

`SALIK_PARKING` is a distinct type (`رسوم المواقف`). Tolls stay `رسوم سالك`, Salik violations `مخالفات سالك`, traffic violations `المخالفات المرورية`. Parking maps to reconciliation `SALIK_PARKING` and never to `VIOLATION`.

Official zero-value crossings remain observation history only. Migration `20261225120000_road_liability_fils_parking` converts historical whole-AED values once. Rollback is safe only while every converted value remains divisible by 100.

Verified on disposable `127.0.0.1:5435/haidara_test`:
- Backend unit: 1267 tests, 1263 pass, 0 fail, 4 skipped.
- Frontend unit: 1057/1057 pass.
- Integration: 24 files, 226/226 pass, including fils financial, migration, finance, invoices, road liabilities, cash/electronic collection, post-close, archive, company isolation, and duplicate protection.
- Backend/frontend typecheck and sequential production builds succeeded.

Exact values `0, 1, 50, 275, 400, 420, 600, 630, 1250` fils and `630 + 420 + 1250 = 2300` stayed integer throughout. Manual damage/fuel remains whole AED; fractional damage/fuel input is rejected. TARS fines worker still accepts whole-AED integers only and is unchanged. Phase 15B is ready for 15C on the fils financial path.

## Phase 15C — Salik financial ingestion, identity and deduplication

Worktree `.worktrees/phase15-salik-financial`, branch `phase15/salik-financial-integration`, starting from Phase 15B `0620ef210ba2e659476223854e063b3f794b4ff8`. `SALIK_FINANCIAL_INGEST_ENABLED=false` by default. No live portal calls, no customer charging, no reconciliation attachment, no post-close receivables, no payment collection, and no financial notifications.

Verified `finish()` snapshots feed `ingestVerifiedSalikSnapshot`. PARTIAL reads ingest independently verified, complete, fresh feeds. Failed, missing, stale, unverified, `COUNT_MISMATCH`, dry-run, and retained merged rows are skipped. Account or company mismatch rejects the batch. Violations stay excluded. Canonical identity is `companyId|accountId|kind|officialRef`. Pending and posted appearances of the same ref remain one event. Pending cards currently expose `رقم العملية` and posted Excel trips expose `رقم الرحلة`; if a disappeared pending ref later meets a different posted ref for the same plate and time, both events stay `REVIEW` with `CROSS_FEED_IDENTITY_UNRESOLVED` rather than becoming two eligible charges. Distinct trips with different refs are not merged by vehicle, amount, or time.

Ingest writes `SALIK_MONITOR` observations with `liabilityId` null. It does not call `ingestRoadObservation`. Positive official tolls and parking, including pending, become `ELIGIBLE_FOR_15D` only after `SalikFinancialPolicy.financialEffectiveAt` and only when occurrence time is on or after that timestamp. Zero stays informational. Missing amounts stay distinct from zero. Office paid/due updates do not settle the customer. Amount corrections keep the first official amount and open a review exception. Disappeared pending rows are not treated as paid. Legacy `PULL_SALIK` ingest is refused while the monitor or ingest flag is on.

Verified on disposable `127.0.0.1:5435/haidara_test`:
- Backend unit: 1272 tests, 1268 pass, 0 fail, 4 skipped.
- Frontend unit: 1057/1057 pass.
- Targeted integration: 10 files, 68/68 pass, including 15C ingest 9/9, Salik read pipeline, fils financial, road liabilities, TARS fines ingest/cycle, cross-source ingest, charge review, finance, and fils migration.
- Backend/frontend typecheck and sequential production builds succeeded.

## Phase 15D — automatic Salik and parking financial integration

Worktree `.worktrees/phase15-salik-financial`, branch `phase15/salik-financial-integration`, starting from Phase 15C `f1d07b2607a849633b15752a6efece913190b587`. `SALIK_FINANCIAL_ATTACH_ENABLED=false` by default and requires ingest. Attachment also requires per-company `financialEffectiveAt`, verified account/company scope, a positive official amount, deterministic identity and custody, and no blocking exception. Historical events before `financialEffectiveAt` are never charged merely because the flag was enabled.

Eligible canonical events promote through existing `RoadLiability` records. The Phase 15C `SALIK_MONITOR` observation is linked, not duplicated. `SalikCanonicalEvent.liabilityId` is unique. Date-only parking uses the Dubai calendar day as a possible occurrence period and auto-attributes only when one custody window covers that whole day. Unresolved pending/posted pairs with different official refs stay review exceptions and cannot create a second liability. ACTIVE and RETOUT keep the official liability OPEN with no collection. REVIEW attaches the official amount once to editable reconciliation. CLOSED creates one post-close receivable and does not reopen the contract. Finalized reconciliation, in-flight payment, or committed totals defer attachment. Official amount is immutable. Authorized staff may increase the customer amount before finalization with a reason; reductions below official are rejected. Reconciliation totals keep combined `salik` and also expose `salikToll` and `salikParking`. Office wallet payment never settles a customer liability. One `road_liability.chargeable` outbox event is written per newly registered positive liability.

Verified on disposable `127.0.0.1:5435/haidara_test`:
- Backend unit: 1274 tests, 1270 pass, 0 fail, 4 skipped.
- Frontend unit: 1057/1057 pass.
- Targeted integration: 12 files, 79/79 pass, including 15D attach 8/8 (scenarios A–H), 15C ingest 9/9, Salik read pipeline, fils financial, road liabilities, TARS fines ingest/cycle, cross-source ingest, charge review, finance, fils migration, and business notifications.
- Exact money: 630 + 420 + 1250 = 2300 fils; zero remains informational; staff increase 600 → 800 fils keeps official 600.
- Attach recovery queries each `attachStatus` with `ORDER BY occurredAt LIMIT 50` and use `salik_canonical_events_attachStatus_occurredAt_idx`. Account-scoped ingest uses `accountId_attachStatus`.
- Backend/frontend typecheck and sequential production builds succeeded.

## Phase 15E — staff Salik, parking, and road-liability UI

Worktree `.worktrees/phase15-salik-financial`, branch `phase15/salik-financial-integration`, starting from Phase 15D `149ee2ab9ded62286ffa4c82eaf6ca294d39f99e`. Financial flags stay off on operational systems. No live portal, payment, or notification-provider calls.

The Violations workspace now shows filter-scoped outstanding toll, parking, violation, and total customer amounts plus unresolved exceptions. Tabs cover all, tolls, parking, violations, needs attention, collected, and exceptions. Workspace tab changes apply queue and kind in one query, and stale list/summary responses cannot overwrite a newer filter. The liability drawer distinguishes official amount, customer amount, and office wallet payment. Authorized staff increase a locked customer amount before finalization with a mandatory reason. Contract details show a compact road-liability finance section. Reconciliation displays `salikToll` and `salikParking` and never adds those components to combined `salik`. The Salik monitor keeps cached reads and adds authorized financial linkage. Chargeable notifications use Arabic AED copy. TARS staff copy localizes REVIEW and UNKNOWN_OUTCOME.

Verified on disposable `127.0.0.1:5435/haidara_test`:
- Backend unit: 1274 tests, 1270 pass, 0 fail, 4 skipped.
- Frontend unit: 1058/1058 pass.
- 15E UI integration: 6/6 pass, including company-scoped outstanding totals, server-side kind/search, official vs customer vs office wallet amounts, contract finance without double-counting settled items, exception retry permission, and UNIQUE/ELITE isolation.
- Playwright functional/visual, one worker: 41/41 pass across Arabic/English workspace, drawer, increase, exceptions, contract finance, reconciliation 23.00 AED, dashboard, Salik linkage, restricted employee, TARS close/return failure, and Salik monitor company switching.
- Backend/frontend typecheck and sequential production builds succeeded.

Phase 15F remains the next financial-operations slice after this UI integration.

## Phase 15E.1 — gallery audit, financial consistency, and staff UX

Independent review of the Phase 15E gallery. Financial flags stay off. No live portal, operational database, worker rebuild, installer, push, merge, or deployment.

Confirmed production fixes: Salik staff status now requires snapshot balance and feed evidence before showing a full sync; official zero liabilities stay out of list/summary/outstanding queries; reconciliation no longer claims that no Salik is attached when road-charge lines exist; a failed TARS close is not presented as still in progress. Playwright fixtures now use one coherent contract dataset (`AED 20.50` outstanding and reconciliation) and wait for settled content.

Staff UX: compact mobile header, two-column KPI/cards, prominent outstanding total, keyboard tabs, collapsible advanced filters, operational Arabic exception copy (`تعذّر تحديد العقد المرتبط`), structured TARS close confirmation, and gold financial links on the Salik monitor.

## Phase 16 — consolidated release hardening

Worktree `.worktrees/phase15-salik-financial`, branch `phase15/salik-financial-integration`, starting from Phase 15E.1 `2171ad47542c21b2b2adbf7ac8e462a37a887fc9`. Published baseline remains `f2e53d7c32d4c148d0cd931d420f37d7b25c98c1`. Financial flags stay off by default. No live TARS/Salik, payment, or notification-provider calls. Isolated databases only on `127.0.0.1:5435`.

Confirmed fixes: Salik attach now writes `road_liability.received` so Pushover and the header inbox fire once per new liability; attach recovery reserves batch slots for `DEFERRED`/`BLOCKED`; unfinished snapshot ingest is recovered from the stored read; TARS fines missing amounts stay null instead of official zero; dashboard road outstanding excludes official zero; DIRECT_COLLECTION drawers show customer-charge confirmation; exceptions loading no longer flashes the empty state; completing maintenance with cost `0` no longer fails the fils ledger conversion. Migration `20261226120000_phase16_blocked_recovery_index` adds `(attachStatus, updatedAt)`.

TARS live mutations remain blocked: `reviewedProfiles` is empty, `portalConfirmationReady()` is false, and `LIVE_READ_ONLY` stays limited to login, egress, and lookup. Worker acceptance version is `1.0.0-rc.6.1.4`. Backend still accepts installed `1.0.0-rc.6.1.2`.

Supervised UAE steps: [uae-field-validation-playbook.md](00-system-overview/uae-field-validation-playbook.md). Migration order: [phase16-migration-rollback-checklist.md](00-system-overview/phase16-migration-rollback-checklist.md).