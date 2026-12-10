# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation`; `haidara_test`; **not production-ready** (placeholder selectors, no live portal)

## P8 remediation

| Item | Status |
|------|--------|
| Git history | Branch reset to `8f14979`; single clean commit (no `deploy/backups/*.dump` in reachable history); stash `p8-all-wip-before-history-rewrite` **retained** |
| Isolated visual E2E | `run-tars-visual-e2e.ts` binds Next to `127.0.0.1` (HMR origin); seeds ELITE `WAITING_OTP`; no global Playwright `Authorization` header |
| Playwright | Visual suite **11/11** after that host bind, portal seed, and fixture keys the UI actually renders (`externalRentalDid`, official operation keys) |
| Integration (haidara_test) | Unchanged this slice: worker **5/5**, login **4/4**, queue **1/1**, create-rental **3/3** |
| Unit TARS | **85/85 PASS** (prior) |

## P8 foundation (prior)

HTTP worker API, runbook, `deploy/docker-compose.tars-worker.yml`, fake-portal integration only.

## Next

Live portal selectors; staging worker dry-run. Do not push this branch until a deployment review.
