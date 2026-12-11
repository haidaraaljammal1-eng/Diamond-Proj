# TARS Portal Automation — project memory

## Branch @ hardening slice (post-`aa02dd1`)

Eight-item remediation: pending cancel, production portal URL, egress gate, logout (unchanged path), SSE poll hardening, CREATE idempotency hooks, plate-match safety, worker secrets (existing HTTP boundary).

### Schema (no new migration)

`TarsPortalAccount.egressConfig` JSON documents per-account/worker egress: `lastCheckedAt`, `lastSuccessAt`, `lastWorkerId`, `lastCountryCode`, `lastErrorCode`. `TarsPortalJob.payload.submissionIntent` records pre-submit phases for `UNKNOWN_OUTCOME` handling.

### Verification (local)

| Gate | Result |
|------|--------|
| Targeted unit (portal URL, egress state, vehicle-match plate, retry) | **7/7 pass** |
| Full integration + visual | **Not re-run** — requires `TEST_DATABASE_URL` → `haidara_test` + bootstrap (guard blocked ad-hoc `haidara`) |
| Baseline `tsc` | Unchanged documented 9+2 (+ local WIP) |

Prior recorded: **190 pass / 2 skip** @ `bb2f14b`.

## Next

Review commit on `feat/tars-portal-foundation`; run full `test:integration` + 11 visual in disposable worktree before merge. No push until approved.