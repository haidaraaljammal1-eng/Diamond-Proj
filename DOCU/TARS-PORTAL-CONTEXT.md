# TARS Portal Automation — project memory

## Validation of `be4d5ad` (worktree `.worktrees/validate-692ea0c`, `haidara_test`)

Prisma guard stayed on. Fake portal only. Docker Desktop was started; `Dockerfile.worker` image was not built.

| Gate | Isolated result |
|------|-----------------|
| Uncertain mutation integration | **2/2** (stale intent → `UNKNOWN_OUTCOME`, no second row; fail does not requeue) |
| Cross-source ingest | **2/2** |
| Road liabilities | **16/16** |
| Pending delete | **3/3** |
| Rental-link reissue | **1/1** |
| TARS unit (no `RUN_INTEGRATION`) | **92 pass / 1 skip / 0 fail** |
| Frontend auth logout | **7/7** |
| Create rental (after egress seed) | **3/3** |
| Portal queue | **1/1** |
| Fines ingest | **3/3** |
| Worker login (after origin fix) | **4/4** |
| Lifecycle / evidence / login-otp / fines cycle / tars-integration | **4/4, 1/1, 3/3, 1/1, 15/15** |
| Frontend `tsc` | **2** errors, same `session-permissions.test.ts` baseline |
| Backend `tsc` before plate fix | **10** = 9 baseline + `vehicle-match.service.ts` `string \| null` |
| Targeted ESLint | clean |
| Playwright visual | **not passed** — timeout waiting for `http://127.0.0.1:3130/ar/login` |
| HTTP worker Docker smoke | **not run** — image not built |

Stacked files without a reset produced extra failures (road-liabilities 15/16, worker 5/6). Those passed or were not treated as product regressions when re-run alone.

Fixes kept: narrow plate number for `tsc`; trust the already-resolved portal origin; seed fresh egress in integration befores.

## Next

Rebuild the worker image for the Docker smoke and re-run the 11 visual tests before merge. No push.