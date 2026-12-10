# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation`; integration `haidara_test`; P5+ (real portal flows) not started

## P1–P2 (done)

Plate/match; portal persistence/queue/RBAC (`d4e5066`, audit `3f841f8`).

## P3 (done) — base `93d0af8`, audit `a080615`

| Item | Detail |
|------|--------|
| Provider + cycle | `PortalTarsProvider`; `runTarsCycle` exported (scheduler optional) |
| CREATE phases | OPEN enqueue; `promoteOpenCreateToAttach` when mapper complete |
| Guards | dedupe job/op; renewal_not_applied; ordering; ELITE isolation |

Tests: lifecycle cycle 3/3; portal provider 2/2; `tars-integration` lifecycle isolation portal off.

## P4 (done) — `tars-worker` base `809114f`, audit fixes after

| Item | Detail |
|------|--------|
| Process | `APP/backend/src/tars-worker/` — graceful shutdown, db/http transports, per-company BrowserContext, `EGRESS_CHECK` only |
| HTTP API | `/api/v1/tars-worker/*`; `tars.worker` scope + optional IP allowlist; complete/fail gated by `attempt`; secrets/session require active lease or `RUNNING` job + `workerId` |
| Fake portal | `tests/fixtures/fake-tars-portal/` only — no real TARS/Salik |
| Deploy | `Dockerfile.worker` (Playwright 1.63.0), compose `mem_limit: 1536m`, `shm_size: 1gb` |

Tests: unit selectors/retry/pacing/evidence; integration worker + queue; audit runs `build`, `build:worker`, ESLint, Docker dist smoke.

## Next (P5)

Real LOGIN and portal flows — not started.