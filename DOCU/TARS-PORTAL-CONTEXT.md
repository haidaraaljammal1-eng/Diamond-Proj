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

## P4 (done) — `tars-worker`

| Item | Detail |
|------|--------|
| Process | `APP/backend/src/tars-worker/` — `main.ts`, `runner.ts`, db/http transports, Playwright context manager, egress/pacing/evidence, selector placeholders, `EGRESS_CHECK` flow |
| HTTP API | `/api/v1/tars-worker/*` — claim, heartbeat, complete, fail, account-secrets, session, evidence; scope `tars.worker` |
| Fake portal | `tests/fixtures/fake-tars-portal/` |
| Deploy | `Dockerfile.worker`, `deploy/docker-compose.tars-worker.yml`, `deploy/tars-worker.env.example` |

Tests: unit selectors/retry/pacing; integration fake portal + db transport + HTTP inject (3/3).

## Next (P5)

Real LOGIN and portal flows — not started.