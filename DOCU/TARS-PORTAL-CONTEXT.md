# TARS Portal Automation — project memory

## Validation (`abf08a7` on `feat/tars-portal-foundation`)

`haidara_test` only, Prisma guard on, fake portal, no push/deploy/live RTA.

| Gate | Result |
|------|--------|
| Playwright visual | **11/11** (`abf08a7`) — do not re-run unless TARS UI/runner changes |
| `tars-worker.integration.test.ts` | **6/6** @ `abf08a7` (`RUN_INTEGRATION`, egress seed in `before`) |
| Backend `tsc` (clean worktree, no tmp-pdf) | **9** errors = baseline (pushover smokes + digest delivery-state) |
| Backend `npm run build` (clean worktree) | **fails on same 9** `tsc` errors — baseline, not TARS regression |
| Frontend `tsc` | **2** baseline (`session-permissions.test.ts`) |
| Frontend `npm run build` (main checkout) | **fails on same 2** `session-permissions.test.ts` errors — baseline |
| Docker HTTP worker smoke | **blocked** — Docker CLI OK; **daemon not running** (`dockerDesktopLinuxEngine` pipe missing). **mcr.microsoft.com DNS resolves.** |

## Action for Docker gate

Start **Docker Desktop** manually, wait until `docker info` succeeds, then run: `cd APP/backend && node scripts/tars-worker-docker-smoke.mjs`.

## Unchanged prior passes

TARS unit **92/1 skip**, tars-integration **15/15**, other portal integration slices per `b93c870`/`abf08a7` notes.