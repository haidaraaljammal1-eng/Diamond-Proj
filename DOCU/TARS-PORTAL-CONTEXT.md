# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation`; `haidara_test`; **not production-ready** (placeholder selectors, no live portal)

## P8 remediation

| Item | Status |
|------|--------|
| Git history | Branch reset to `8f14979`; single clean commit (no `deploy/backups/*.dump` in reachable history); stash `p8-all-wip-before-history-rewrite` **retained** |
| Isolated visual E2E | `run-tars-visual-e2e.ts` — Credentials via `api/dev/tars-visual-e2e-session`, `PLAYWRIGHT_STORAGE_STATE` + bearer probe; `depositAmount` removed from seed |
| NextAuth / proxy | `next.config.ts` isolated `AUTH_URL`; `client.ts` prefers `/api/auth/session`; dev routes gated `TARS_VISUAL_E2E=1` |
| Playwright | Re-run in progress (`npm run test:tars-visual-e2e`) |
| Integration (haidara_test) | `tars-worker` **5/5**; `tars-worker-login` **4/4**; `tars-portal-queue` **1/1**; `tars-portal-create-rental` **3/3** — bootstrap sets `TARS_SECRET_KEY` + `TARS_PORTAL_DRY_RUN_DEFAULT=false`; lease release on `pauseWaitingInput` |
| Unit TARS | **85/85 PASS** (prior) |

## P8 foundation (prior)

HTTP worker API, runbook, `deploy/docker-compose.tars-worker.yml`, fake-portal integration only.

## Next

Fix visual auth cookie/session for isolated runner; re-run Playwright; live portal selectors; staging worker dry-run.