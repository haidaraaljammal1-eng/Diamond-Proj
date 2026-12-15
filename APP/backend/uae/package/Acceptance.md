# Disposable Windows acceptance

Record OS build, operator, date, hardware, archive and manifest hashes, service identity, observed result and sanitized error for each step. No steps are pre-certified.

1. With no development tools installed and downloads blocked, verify unsigned consent and cancellation. Modify one file in a copy, then test missing and extra files and invalid signatures. All must fail. Check spaces and Unicode in the extraction path.
2. Install via both methods on separate snapshots. Verify service ACLs, virtual account, delayed start and recovery. Confirm ordinary users cannot read config or write binaries. Run Acceptance.ps1 -RestartCheck.
3. DEFERRED until an approved UAE office maintenance window. Test cold startup without interactive login. Verify fresh server heartbeats before login. Run Acceptance.ps1 and compare device and instance IDs. Inspect the Chromium process during a probe to confirm Session 0.
4. Disconnect the test network, restore it, revoke the test key and rotate it. Confirm no secrets in output. Terminate only the test engine and then test browser. Verify backoff, recovery, no orphan descendants and no second instance. Stop while offline and verify bounded shutdown.
5. Check company and key mismatches, blocked modes, empty read allowlist, kill switch and stale job behavior. Run DEMO only against synthetic fixtures. Confirm no real portal or business data access.
6. Record sc.exe qc DiamondUAEWorker before and after each change. Verify the quoted binary path, NT SERVICE\DiamondUAEWorker, delayed auto-start and new release directory. Upgrade, roll back, verify identity and fresh health, remove, and check SCM, files, service descendants and credentials are gone. Revoke test keys.

On the isolated RC5 development host, use APP/backend/uae/accept-service.ps1 with the extracted payload path and publisher-provided manifest digest. This invokes the consent prompt, stages a fresh service, tests the full synthetic chain, then exercises restart and forced child and host recovery. It stops the service and test database afterwards. Use Admin.ps1 Remove to finish removal. Perform reboot and network testing separately with a persistent authorized test endpoint. Never run forced crash tests against operational services.
