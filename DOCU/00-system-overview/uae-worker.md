# Diamond UAE Worker 1.0.0-rc.4

This internal Windows candidate supports pre-live device validation and synthetic full-engine execution. The European Fastify application remains the sole coordinator. No service is deployed by this change. Do not send live jobs to this release.

## Architecture and controls

- SCM starts DiamondUAEWorker with a dedicated virtual account. The Go host was adapted from the synthetic 0.2.0-svc-demo service handler. The coordinator and synthetic executable are excluded.
- Go creates a Node process whose bootstrap waits for stdin. After Job Object assignment the host passes configuration over the anonymous pipe. Closing stdin aborts the loop. The bounded stop falls back to terminating the job. A fresh process gets a fresh execution UUID. SCM and the host independently handle crashes.
- The Windows TypeScript entry now uses createWorkerRunner and its entire flow registry over the existing HTTP transport. Build metadata records nine flow modules and bundled dependencies. The Prisma alias supplies error classes used by shared code. No generated database client or DB transport is needed on the office machine.
- DISCOVERY and LIVE_READ_ONLY report health only. LIVE cannot be selected. DEMO may run login, staff OTP, session recovery, create with a synthetic renter challenge, update, return, settlement, cancellation, traffic fines, Salik and egress. The synthetic renter challenge uses the isolated OTP mailbox while the CREATE job owns the account. This is a fixture exercise only. Official OTP sequencing is unresolved.
- The worker overwrites the portal destination. Service workers, redirects and WebSockets are blocked. Only GETs to explicit paths at http://127.0.0.1:18787 are allowed. Credentials come from synthetic accounts in DEMO. Uploaded evidence contains an allowlisted checkpoint label only. No screenshot, page content, OTP or URL query is sent.
- Device authorization checks authenticated key prefix, UUID, instance, mode, company, job kind and status, fresh heartbeat, lease owner and attempt where applicable. Job heartbeats renew the account lease. Mutations require acknowledged intent. Missing receipts go to UNKNOWN_OUTCOME. The server requires matching submission intent before accepting mutation success, except a stored CREATE reference. Review remains manual. Never mark an external effect successful from local counters.
- Dashboard.ps1 is a Windows Forms administrator tool. Configuration, status, service controls, browser and connectivity checks and sanitized export also remain available from Admin.ps1. The dashboard does not run with the service or open a socket.
- Existing queue ownership, account leases and submission intent remain server-side. The legacy runner drains renewals before result writes. Stale jobs with an intent become UNKNOWN_OUTCOME. Reconcile from authoritative external records before any subsequent action. No automatic replay.
- The service configuration lives under ProgramData\\DiamondUAEWorker. DPAPI LocalMachine requires the restrictive directory ACL because machine-scope ciphertext alone cannot isolate local users. The service may write only the state subdirectory within that tree. State contains bounded health history, temporary Chromium files and rotating host retry logs. An administrator controls configuration and can read secrets. Treat the endpoint as trusted and managed.
- The installer pins the payload manifest digest inside the unsigned stub. Verify the complete installer or archive against a separately distributed release hash before use. Do not lower endpoint security settings. A local attacker who can replace the binary and the trusted checksum can defeat unsigned integrity checks.

## Server provisioning

Provision a separate revocable API key with only tars.worker. Use the existing IP allowlist and HTTPS reverse proxy. Set TARS_UAE_DEVICES on the server to a JSON array with one record per key prefix. Example shape follows.

~~~json
[{"prefix":"cxk_example","device":"00000000-0000-4000-8000-000000000001","company":1,"mode":"DISCOVERY"}]
~~~

Replace all examples. Device UUID comes from installation. The existing API key middleware authenticates every request. Device and instance are policy identifiers, not hardware attestation. POST /api/v1/tars-worker/device-health accepts bounded typed metadata and writes an audit event. Rotate the key and binding together and revoke the old key. No enrollment endpoint exists. Unbound HTTP workers are denied. Coordinate migration before deploying backend changes.

DEMO requires a loopback request, NODE_ENV=test, TARS_UAE_SYNTHETIC=true, RUN_INTEGRATION=true, matching TEST_DATABASE_URL and DATABASE_URL targeting haidara_test, enabled portal and account and a uae-demo: job prefix. Egress remains scoped to the current worker and portal. The test-only legacy fixture switch TARS_LEGACY_FIXTURES=true requires NODE_ENV=test, RUN_INTEGRATION=true, matching TEST_DATABASE_URL and DATABASE_URL and no device list. Never enable it on an operational host.

## Build and verification

From APP/backend on Windows x64 use Node 24.18.0, Go 1.25.14, npm lockfile and cached Playwright chromium_headless_shell-1243. Use a fresh output directory outside source control. The build needs a local copy of the Node 24.18.0 LICENSE from the official Node repository.

~~~powershell
npm.cmd ci --no-audit --no-fund
npm.cmd run db:generate
go -C uae mod download
node --max-old-space-size=4608 node_modules/typescript/bin/tsc --noEmit
node_modules/.bin/playwright.cmd install chromium --only-shell
node uae/build.cjs ../../../RC4-output ../../../UAE-build-scratch/NODE-LICENSE
node uae/smoke.cjs <disposable-extracted-payload>
node uae/browser-recovery.cjs <disposable-extracted-payload>
~~~

The build script compiles the service-specific TypeScript entry with the lockfile esbuild. The Windows ZIP and self-extracting EXE share the same manifest. Output timestamps may differ. See APP/backend/uae/package/README.md, Acceptance.md and Discovery.md. Use a disposable machine for elevated tests.

See [RC4 package and discovery acceptance](uae-worker-rc4-evidence.md), [RC3 installer correction and evidence](uae-worker-rc3-evidence.md), [RC2 evidence](uae-worker-rc2-evidence.md) and [RC1 evidence](uae-worker-evidence.md).

See the [source review](uae-worker-review.md), [remaining Windows acceptance](uae-worker-rc3-followup.md) and [manual discovery kit](../../APP/backend/uae/discovery/AnyDesk.md).
