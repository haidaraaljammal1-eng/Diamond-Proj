# TARS Portal Automation — project memory

## Validation (`b93c870` base + verification commit on `feat/tars-portal-foundation`)

`haidara_test` only, Prisma guard on, fake portal, no push/deploy/live RTA.

| Gate | Result |
|------|--------|
| Playwright visual (`test:tars-visual-e2e`) | **11/11** (`playwrightExit: 0`, webpack `127.0.0.1`, egress seed) |
| `tars-worker.integration.test.ts` | **6/6** (`RUN_INTEGRATION`, `seedFreshPortalEgress` in `before`) |
| Backend `tsc` | **9** baseline errors (pushover smokes + digest delivery-state); plate fix OK |
| Frontend `tsc` | **2** baseline (`session-permissions.test.ts`) |
| Targeted ESLint (TARS touch) | clean |
| Docker HTTP worker smoke | **blocked** — `docker build` cannot resolve `mcr.microsoft.com` (local DNS) |

## Unchanged from prior slice

Uncertain mutation **2/2**, cross-source **2/2**, road-liabilities **16/16**, TARS unit **92/1 skip**, tars-integration **15/15**, other portal integrations isolated pass.

## Next

Re-run `node scripts/tars-worker-docker-smoke.mjs` when Docker registry DNS works; optional full `npm run build` on frontend after baseline `tsc` cleanup.