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