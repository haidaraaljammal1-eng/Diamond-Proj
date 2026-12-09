# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation` from `deployment/contabo-unified-20261107`
- Integration DB: `haidara_test` only for queue tests; fresh baseline uses `diamond_fresh_*` only
- P3+ not started

## P1 (done)

Plate + secondary match; portal env scaffolding; number-only fleet ambiguity.

## P2 (done) — base `d4e5066`, audit fix `041f15d`

| Item | Detail |
|------|--------|
| Migration | `20261209140000_tars_portal_persistence` (future=13 in fresh-baseline ok on `diamond_fresh_p2audit`) |
| Queue | dedupe P2002; concurrent claims (2 cos); same company serialised; stale→QUEUED; backoff `attempt-1` |
| Secrets | `encryptWithKey`/`TARS_SECRET_KEY`; DTO hints only; wrong key throws on decrypt |
| Flags | `isPortalActiveFor` fail-closed unless global on + fresh 30s cache + account.enabled |
| RBAC | `tars.operate/manage` in catalog (152 rows); `tars.worker` scope; no staff routes → FN coverage N/A |

Tests: unit portal queue/active/config + RBAC catalog; integration `tars-portal-queue.integration.test.ts` 1/1 on `haidara_test`.

## Next (P3)

Portal provider + lifecycle poller — not started.