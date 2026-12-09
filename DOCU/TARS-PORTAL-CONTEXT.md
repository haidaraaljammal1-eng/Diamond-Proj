# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation` from `deployment/contabo-unified-20261107`
- Integration DB: `haidara_test` only; secrets never in docs/git
- P3+ not started: no `PortalTarsProvider`, worker routes, or lifecycle poller

## P1 (done)

Plate parse + secondary vehicle match; inactive portal env flags; docs `DOCU/04-api-contracts/tars-portal-foundation.md`. Number-only plates ambiguous when fleet shares the numeric token.

## P2 (done)

| Item | Detail |
|------|--------|
| Migration | `20261209140000_tars_portal_persistence` |
| Schema | `prisma/schema/tars-portal.prisma`; `CANCEL_RENTAL` on `TarsOperationType` |
| Services | `portal-account.service.ts`, `portal-job.queue.ts`, `portal-active.cache.ts`, `tars-portal-crypto.ts` |
| Permissions | `tars.operate`, `tars.manage` (seed + catalog) |
| API scope | `tars.worker` |
| Notifications | `tars.login_otp_required`, `tars.job_failed`, `tars.egress_blocked`, `tars.unmatched_rows` |
| Active gate | `refreshPortalActiveCache` + `isPortalActiveFor` = global `TARS_PORTAL_ENABLED` && account.enabled (30s cache, fail-closed stale) |

Tests: `tars-portal-queue.test.ts` (unit); `tars-portal-queue.integration.test.ts` (1/1 on `haidara_test`).

## Next (P3)

`PortalTarsProvider`, lifecycle poller, wire `isPortalActiveFor` refresh in worker/scheduler — do not start without explicit task.