# Diamond UAE Worker 1.0.0-rc.1

This internal Windows candidate supports pre-live device validation. The European Fastify application remains the sole coordinator. No service is deployed by this change. Do not send live jobs to this release.

## Architecture and controls

- SCM starts DiamondUAEWorker with a dedicated virtual account. The Go host was adapted from the synthetic 0.2.0-svc-demo service handler. The coordinator and synthetic executable are excluded.
- Go creates a Node process whose bootstrap waits for stdin. After Job Object assignment the host passes configuration over the anonymous pipe. Closing stdin aborts the loop. The bounded stop falls back to terminating the job. A fresh process gets a fresh execution UUID. SCM and the host independently handle crashes.
- The restricted TypeScript entry uses the existing HTTP transport, company browser contexts and egress flow. The package excludes the DB transport, Prisma, full mutation registry, scheduler, portal credentials, API master keys and all inbound listeners. Database and generic CLI workers remain separate. The existing generic start:worker command is not the Windows entry.
- Production DISCOVERY and LIVE_READ_ONLY report health only. The authorized operator uses the manual discovery worksheet. No selectors are verified and LIVE has no activation path in this build. The isolated test backend may authorize a DEMO egress probe. All job URLs are replaced with a fixed fixture origin. No real egress, agency or session status is inferred.
- Existing queue ownership, account leases and submission intent remain server-side. The legacy runner drains renewals before result writes. Stale jobs with an intent become UNKNOWN_OUTCOME. Reconcile from authoritative external records before any subsequent action. No automatic replay.
- The service configuration lives under ProgramData\\DiamondUAEWorker. DPAPI LocalMachine requires the restrictive directory ACL because machine-scope ciphertext alone cannot isolate local users. The service may write only the state subdirectory within that tree. State contains bounded health history, temporary Chromium files and rotating host retry logs. An administrator controls configuration and can read secrets. Treat the endpoint as trusted and managed.
- The installer pins the payload manifest digest inside the unsigned stub. Verify the complete installer or archive against a separately distributed release hash before use. Do not lower endpoint security settings. A local attacker who can replace the binary and the trusted checksum can defeat unsigned integrity checks.

## Server provisioning

Provision a separate revocable API key with only tars.worker. Use the existing IP allowlist and HTTPS reverse proxy. Set TARS_UAE_DEVICES on the server to a JSON array with one record per key prefix. Example shape follows.

~~~json
[{"prefix":"cxk_example","device":"00000000-0000-4000-8000-000000000001","company":1,"mode":"DISCOVERY"}]
~~~

Replace all examples. Device UUID comes from installation. The existing API key middleware authenticates every request. Device and instance are policy identifiers, not hardware attestation. POST /api/v1/tars-worker/device-health accepts bounded typed metadata and writes an audit event. Rotate the key and binding together and revoke the old key. No enrollment endpoint exists. Unbound HTTP workers are denied. Coordinate migration before deploying backend changes.

DEMO additionally requires NODE_ENV=test, TARS_UAE_SYNTHETIC=true, an isolated database, enabled portal and account and a queued TARS EGRESS_CHECK with a uae-demo: dedupe prefix. The test-only legacy fixture switch TARS_LEGACY_FIXTURES=true requires NODE_ENV=test, RUN_INTEGRATION=true, matching TEST_DATABASE_URL and DATABASE_URL and no device list. Never enable it on an operational host.

## Build and verification

From APP/backend on Windows x64 use Node 24.18.0, Go 1.25.14, npm lockfile and cached Playwright chromium_headless_shell-1243. Use a fresh output directory outside source control. The build needs a local copy of the Node 24.18.0 LICENSE from the official Node repository.

~~~powershell
npm.cmd ci --no-audit --no-fund
npm.cmd run db:generate
node --max-old-space-size=4608 node_modules/typescript/bin/tsc --noEmit
node_modules/.bin/playwright.cmd install chromium --only-shell
node uae/build.cjs ../../Release ../../NODE-LICENSE
node uae/smoke.cjs ../../Release/payload
~~~

The build script compiles the service-specific TypeScript entry with the lockfile esbuild. The Windows ZIP and self-extracting EXE share the same manifest. Output timestamps may differ. See APP/backend/uae/package/README.md, Acceptance.md and Discovery.md. Use a disposable machine for elevated tests.

See [test evidence](uae-worker-evidence.md).
