# TARS Portal Automation — project memory

## Verification after `0626103` (haidara_test)

Bootstrap: `npm run test:integration:prepare` with `TEST_DATABASE_URL` → `haidara_test`. Prisma guard stayed on. Fake portal only.

| Gate | Result |
|------|--------|
| Pending delete integration | **3/3** (QUEUED, WAITING_INPUT+DID, dry-run FAILED, RUNNING claim blocked, succeeded CREATE) |
| TARS worker integration | **6/6** including HTTP egress schedule, stale block, recovery, worker id |
| Backend unit (intent, custody windows, egress, plate, retry, secrets, SSE poll) | **9/9** |
| Frontend logout | **7/7** — every `forceStaffLogout` path revokes once; revoke failure still `signOut`s |
| Targeted ESLint | clean after unused-import removal |
| Full visual 11 + repo typecheck/build | **not re-run this pass** |
| Baseline tsc | still the documented 9 backend + 2 frontend lines |

`egressConfig.lastSuccessAt` gates non-egress claims (2h). Stale RUNNING jobs with `submissionIntent` fail as `UNKNOWN_OUTCOME` (no requeue). HTTP worker startup rejects `DATABASE_URL` and drops `TARS_SECRET_KEY` / `AUTH_SECRET`.

## Next

Re-run typecheck, builds, and the 11 visual tests before merge. No push.