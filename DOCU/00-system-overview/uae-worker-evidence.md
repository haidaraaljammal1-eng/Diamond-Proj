# Windows pre-live evidence, 14 December 2026

Verdict **NOT_READY**. Internal 1.0.0-rc.1 only. Native Windows x64, non-elevated interactive session. Branch feat/diamond-uae-worker based on origin/tars-work 91980bce92f7e11931368ff4e9bd7bf373ae5a64. Existing checkout and Smart Salik work excluded.

## Checks performed

- Go 1.25.14, golang.org/x/sys v0.42.0. From APP/backend/uae run go test -count=1 -v ./host with DIAMOND_TEST_PAYLOAD pointing at an extracted test copy. All three passed. Bounds on jittered backoff, abrupt Job Object closure, and interactive host launch with synthetic LocalMachine DPAPI data, packaged Node, Chromium self-test, authenticated loopback health and stdin shutdown. Go vet passed. The race build failed because no gcc was available for CGO.
- Node 24.18.0, Playwright 1.63.0, Chromium headless shell 1243. Full strict backend typecheck passed with node --max-old-space-size=4096 node_modules/typescript/bin/tsc --noEmit. An earlier default-heap run exhausted memory.
- node uae/smoke.cjs <extracted-copy> passed. Startup offline, HTTP 403, recovery to ONLINE, revoked access, no sentinel credential in status, no discovery polling despite a poll grant, and clean pipe shutdown. The smoke uses a synthetic HTTP responder. Browser coverage includes cookie isolation and context recreation after closing the browser. A hard Chromium crash during an external mutation was not tested.
- TARS unit suite first returned 112 passes and two cancelled by the disposable DB name guard. Both passed on rerun against haidara_test. Three added tests passed for missing and duplicate intent, rejected non-loopback HTTP, and browser separation and recovery.
- PostgreSQL 12 in a separate loopback-only cluster on port 56943 with disposable haidara_test, Prisma db push from this branch. No shared DB, live portal or payment processor used. This does not establish migration deployability.
- Initial integration attempt with a different disposable DB name was refused by the guard. Corrected 50-case run returned 32 passed, two failed and 16 cancelled. All 18 subsequently passed across targeted runs. No single clean 50-case run is claimed.
- Car-Out initially hit Fastify startup timeout, then picked up an unrelated queued job. Fresh database rerun passed. The five create wizard cases passed on their own fresh database with TARS_PORTAL_DRY_RUN_DEFAULT=false only for the loopback fake portal. A prior submit had correctly stopped at TARS_DRY_RUN. All three fines ingest tests passed on rerun after an initial queued result. All 15 integration foundation cases passed with the offline Stripe account fixture after missing test payment configuration caused a 409.
- Passing coverage includes cross-source deduplication, lifecycle scheduling, stale intent and UNKNOWN_OUTCOME, company leases, worker-scoped egress, OTP persistence and reuse, injected HTTP routes, evidence authorization and fake portal flows. Legacy HTTP fixture coverage does not demonstrate those operations are available on the restricted Windows build.
- The extended device integration test also passed with backend authentication. It covers wrong UUID, blocked claim and cycles, kill switch, company-scoped DEMO claim, denied mutation, heartbeat, duplicate result rejection and revoked key.
- Tampering with a fixture file was rejected. An early staging build failed verification because Chromium changed debug.log. The build now removes that development log before hashing. The final portable ZIP passed PowerShell verification and native host tests after .NET extraction to a path containing Arabic characters and spaces. Windows tar failed to extract to that Unicode path. Use .NET ZipFile or Explorer. The non-admin installer test stopped before SCM registration as intended.

## Test reproduction

Run from APP/backend with NODE_ENV=test, RUN_INTEGRATION=true, DATABASE_URL and TEST_DATABASE_URL identical and pointing only at a disposable haidara_test. Generate independent random test environment secrets. Use TARS_PORTAL_ENABLED=true and the existing fake portal fixtures. Set TARS_LEGACY_FIXTURES=true for legacy injected HTTP suites only. Use separate clean databases for suites that claim from the global queue.

~~~powershell
node --import tsx --test --test-concurrency=2 "tests/unit/tars*.test.ts"
node --import tsx --test --test-concurrency=1 "tests/integration/tars*.test.ts"
node --import tsx --test tests/integration/tars-uae-device.test.ts
~~~

For the integration foundation alone, set TARS_PORTAL_ENABLED=false, LEGACY_CARD_LINK_ENABLED=true and STRIPE_SECRET_KEY to the synthetic literal sk_test_integration_fake. Run node --require ./tests/fixtures/uae-offline-account.cjs --import tsx --test tests/integration/tars-integration.test.ts. This preload replaces Stripe account lookup only for this test process.

## Outstanding acceptance

No administrator installation, upgrade, rollback, removal, forced service crash, reboot, Session 0 or actual UAE egress verification was executed. No live portal discovery or selector validation against RTA occurred. The service has no arbitrary URL or command feature. Its production modes cannot perform portal operations. Follow the packaged Acceptance.md and Discovery.md before any expansion.
