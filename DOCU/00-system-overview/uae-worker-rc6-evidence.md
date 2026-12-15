# Diamond UAE Worker RC6 • real TARS portal adapter • 15 December 2026

**PRE_LIVE_READY_WITH_LIMITATIONS** — discovery selectors compiled into the worker; no authorized live portal mutations were executed in this build environment.

Baseline: RC5 commit `927e3bcf0313120317db9dc12fd7d9800df6475f`. RC5 artifacts stay unchanged.

## Delta from RC5

| Component | RC6 disposition |
|-----------|-----------------|
| Staff OTP + session recovery | **Extended** — real `login.rta.ae` flow with mobile/email delivery candidates |
| Synthetic five-step wizard | **Preserved** — loopback profile unchanged |
| Real create / update / close adapters | **Added** — parallel code path when `resolvePortalProfile` is `real` |
| Additional drivers | **Extended** — manual `MANUAL_TARS_COMPLETION` pause (no silent skip) |
| Vehicle damage on close | **Extended** — damaged or unknown damage blocks automation |
| RETURN vs SETTLE | **Modified** — real RETURN defers; real SETTLE performs single Close Contract |
| Selector registry | **Added** — compiled candidates + explicit unverified list |
| LIVE grants | **Preserved** — empty `reviewedProfiles`; mutations fail closed |
| Windows packaging | **Extended** — version `1.0.0-rc.6`, device enum includes rc.6 |

## Regression (local)

Run from `APP/backend` with `uae/regression.ps1` environment (disposable JWT secrets, `RUN_INTEGRATION=true`, isolated DB). RC6 adds unit coverage in `tests/unit/tars-real-portal.adapter.test.ts` and updates selector unit expectations.

## RC6 build (office acceptance package)

```powershell
cd APP\backend
npm.cmd run typecheck
node uae/build.cjs ..\..\..\Diamond-UAE-Worker-1.0.0-rc.6 ..\..\..\UAE-build-scratch/NODE-LICENSE
```

Discovery-only (no synthetic engine): append `--discovery-only` to a **fresh** output directory.

Record SHA-256 from `SHA256SUMS` in the release folder after build. Do not rebuild RC5.

## UAE office acceptance checklist

1. Install RC6 setup on the Windows service host (Session 0 capable).
2. Enroll device against isolated Diamond staging; confirm `1.0.0-rc.6` in heartbeat.
3. Set `TARS_ELITE_BASE_URL=https://tars.rta.ae` on staging backend only (never copy DEMO config).
4. Store portal username/password on `TarsPortalAccount`; set `egressConfig.tarsRentalCounter` to the exact rental location label from TARS.
5. Keep `dryRun: true` and empty LIVE grants until RTA authorization is recorded.
6. Verify egress (`EGRESS_CHECK`), staff OTP via Diamond card, session reuse, read-only dashboard navigation.
7. With explicit authorization: exercise create dry-run, update dry-run, undamaged close dry-run; capture evidence keys.
8. Confirm additional-driver and damaged-vehicle jobs park with `MANUAL_TARS_COMPLETION`.
9. Validate reboot persistence and rollback using preserved RC5 installer if RC6 must be reverted.

## Remaining live acceptance

- Runtime locator verification on ELITE (and separately UNIQUE).
- PDF upload acceptance on official signed contract rendering.
- Authoritative post-submit DID / agreement reconciliation query.
- Salik table row selectors for ingestion-only reads on close page.
- Resident / GCC category field rules and identity document association.
- Intermittent pre-intent `NETWORK_ERROR` (not reproduced in RC6 build).