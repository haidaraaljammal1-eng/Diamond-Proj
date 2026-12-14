# Diamond UAE Worker source review

Scope is the local feat/diamond-uae-worker branch from 91980bce92f7e11931368ff4e9bd7bf373ae5a64. RC1 0cfb6a1 introduced the supervisor, worker API policy and packaging. RC2 e772f99 integrated the synthetic flow registry and maintenance dashboard. RC3 f90c5dd corrected native argument handling. Subsequent acceptance evidence, developer tests and the discovery worksheet are independent of the installed binaries.

**PRE_LIVE_READY_WITH_LIMITATIONS** for supervised synthetic validation and authorized manual discovery. The office installation, unattended overnight operation and real portal actions have no release approval.

## Review order

1. Inspect APP/backend/src/modules/integrations/tars-portal/routes/external/v1/tars-worker. Confirm the existing key scope and per-device policy, instance, company, job, lease, status, attempt, intent and mode checks. Migration concern: existing standalone HTTP workers without a binding will be denied. Do not enable legacy fixtures outside synthetic tests.
2. Review portal-job.queue.ts, portal-external-mutation.ts and APP/backend/src/tars-worker/runner.ts together. Look for loss of ownership, duplicate completion and stale intents. Require manual review of UNKNOWN_OUTCOME. The backend remains the only queue. No new database model, permission or production credential was added.
3. Inspect the HTTP transport, windows.ts, browser routing, evidence and existing flow modifications. Verify the fixed fake destination, blocked redirects, OTP handoff and empty live allowlist. Look specifically for accidental changes to non-Windows callers. Synthetic receipts and country codes provide no real portal evidence.
4. Review APP/backend/uae/host, setup, package and build.cjs. Check Job Object assignment, DPAPI, Windows path quoting, delayed startup, recovery actions, authenticated health and rollback. Validate the package and independently distributed hashes before elevation. The release is unsigned.
5. Review the tests and fake fixtures separately. The acceptance helpers can stop the synthetic service, switch verified versions or request removal. Never run them on a production service. Network tests use a local endpoint. The AnyDesk worksheet has no automation or authentication capability.

## Findings and disposition

| Priority | Finding | Required disposition |
| --- | --- | --- |
| Release blocker | RC3 and RC4 include DEMO and synthetic selectors. Upgrades retain protected state. | Keep this installation isolated. A production release must exclude test assets and refuse test state. |
| Acceptance pending | Reboot and pre-login DEFERRED. Physical WAN, installed upgrade, rollback and removal await verification. | Use the [operator sequence](uae-worker-rc3-followup.md) and retain sanitized results. |
| Panel | Operator confirmed all seven RC3 controls. RC4 includes the corrected writer and packaged dialog test. | See [RC4 scope and test evidence](uae-worker-rc4-evidence.md). |
| External dependency | No live authorization, real UAE egress proof, verified selectors or official OTP order. | Use the [authorized discovery kit](../../APP/backend/uae/discovery/AnyDesk.md) after written approval. |
| Engineering backlog | One of the five original backend failures remains under isolated settings, plus repository lint failures and an invalid archive response schema. No race-detector coverage. | See [diagnostics](uae-worker-rc3-followup.md) for reproduction. Track independently of the Windows acceptance. |

The source patch includes the worker, integration changes, synthetic tests and documentation. No release EXE, ZIP, browser, machine state, runtime credential or raw HTTP transcript belongs in the patch. No Smart Salik implementation is part of this review. Read [the actual RC3 acceptance](uae-worker-rc3-evidence.md) before comparing the older build-time reports.

## Local read-only inspection

~~~powershell
Set-Location 'D:\projects\DiamondElite\fullproject\UAE'
git log --oneline 91980bc..HEAD
git diff --stat 91980bc..HEAD
git diff --check 91980bc..HEAD
git diff 91980bc..HEAD -- APP/backend/src/modules/integrations/tars-portal APP/backend/src/tars-worker
git diff 91980bc..HEAD -- APP/backend/uae APP/backend/tests DOCU
~~~
