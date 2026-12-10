# TARS Portal Automation — project memory

## Validation @ `692ea0c` (+ integration bootstrap fix)

Worktree: `.worktrees/validate-692ea0c` (detached `692ea0c`), deps via `node_modules` junction; local WIP untouched.

| Gate | Result |
|------|--------|
| Backend `tsc` / `build` | **BASELINE FAIL** (9 errors: pushover smokes + digest delivery-state) |
| Frontend `tsc` / `build` | **BASELINE FAIL** (`session-permissions.test.ts` refreshToken) |
| ESLint (TARS paths) | **BASELINE FAIL** (1 unused `company` in fines-admin) |
| TARS unit | **86 pass / 0 fail / 2 skip** |
| Auth logout unit | **7 pass / 0 fail** |
| Integration (16 suites, reset each) | **86 pass / 0 fail / 0 skip** |
| Playwright visual (`TEST_DATABASE_URL`) | **11 pass / 0 fail** |

**Evidence:** B1 `rental-link-reissue` 1/1; B2 worker+queue+login; B3 `pending-rental-request-delete` 2/2; B4 lifecycle 4/4; B5 logout 7/7; S1/S2 create-rental 3/3 + fines-ingest 3/3; S3 portal unit; S6 lifecycle; S7 visual session spec.

**Regression fix:** `integration-bootstrap` sets `TARS_PORTAL_ENABLED` + test base URL override; fines-ingest failure test restores allowlisted dead port.

## Next

Merge review only — no push until approved.