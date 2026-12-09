# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation` from `deployment/contabo-unified-20261107`
- Integration DB: `haidara_test` only; fresh baseline `diamond_fresh_*`
- P4+ not started

## P1–P2 (done)

Plate/match; portal persistence/queue/RBAC (`d4e5066`, audit `3f841f8`).

## P3 (done)

| Item | Detail |
|------|--------|
| Provider | `PortalTarsProvider` (`name: portal`) enqueues jobs, async poll + `waitingFor` |
| Router | `createTarsProvider` → portal when `isPortalActiveFor`; Prisma wired in plugin |
| Poller | `tars-lifecycle.cycle.ts` → `background-runner` + exported `runTarsCycle` |
| Nudge | `contract.rental_link_issued` outbox on RENTAL link (`dedupe: first`) |
| CREATE | OPEN-stage via `createRentalOpen` when customer/licence missing |

Tests (integration bootstrap): `tars-portal-provider.test.ts`, `tars-lifecycle-cycle.integration.test.ts`; lifecycle/portal off unchanged.

## Next (P4)

`tars-worker` Playwright entrypoint — not started.