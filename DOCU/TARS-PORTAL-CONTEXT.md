# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation`; integration `haidara_test`; P4+ not started

## P1–P2 (done)

Plate/match; portal persistence/queue/RBAC (`d4e5066`, audit `3f841f8`).

## P3 (done) — base `93d0af8`, audit `a55d256`

| Item | Detail |
|------|--------|
| Provider + cycle | `PortalTarsProvider`; `runTarsCycle` exported (scheduler optional) |
| CREATE phases | OPEN enqueue; `promoteOpenCreateToAttach` when mapper complete |
| Guards | dedupe job/op; renewal_not_applied; ordering; ELITE isolation |

Tests: lifecycle cycle 3/3; portal provider 2/2; `tars-integration` lifecycle isolation portal off.

## Next (P4)

`tars-worker` — not started.