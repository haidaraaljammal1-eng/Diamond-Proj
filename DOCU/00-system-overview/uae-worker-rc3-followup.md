# RC3 remaining acceptance and review

See [elevated acceptance evidence](uae-worker-rc3-evidence.md) and [AnyDesk discovery procedure](../../APP/backend/uae/discovery/AnyDesk.md). Use the existing synthetic Windows installation. The package, original pre-install report and release hashes remain unchanged. The following scripts are developer tests outside the installer.

## Windows operator sequence

Panel and BeforeBoot preparation completed. Do not repeat them. Continue with CancelBoot, UpgradeRollback and Remove below.

These steps need an elevated 64-bit Windows PowerShell console on the original acceptance machine. The scripts verify the pinned installed files, identity, quoted path and delayed start. They require the original stopped DEMO fixture at its recorded loopback URL and a stopped test API. Never run these tests against an operational service. Record each result separately. Use only a local maintenance window when parallel work is saved. No unapproved restart, forced application close or network adapter change is needed.

~~~powershell
Set-Location 'D:\projects\DiamondElite\fullproject\UAE\APP\backend'
.\uae\acceptance\remaining.ps1 -Phase Panel
~~~

The Panel test temporarily replaces the protected synthetic configuration using the corrected source Save-WorkerConfig function. The installed host, dashboard, admin utility and pinned RC3 files remain unchanged. It runs a loopback health responder with an ephemeral random credential and no jobs. It checks ONLINE, OFFLINE and ONLINE again on the same instance and opens Dashboard.ps1.

- Check version, device, service and status. Compare service state with Get-Service DiamondUAEWorker. No UAE network proof is expected.
- Test API must require a newer heartbeat. Test browser runs in the administrator session. Export ZIP must create only the allowed status report. Inspect it locally. Open Configure, confirm a masked input and cancel.
- Click Restart, wait for ONLINE, Stop and verify Stopped, then Start and wait for ONLINE. Close the window while the service is running. The test verifies an additional heartbeat and export structure. It stops the service and restores the original encrypted configuration. Record the individual button outcomes. A script pass alone does not certify every button.
- This outage test closes the socket and listener. A physical Internet interruption is a different test. On a dedicated office test device with a separately approved remote HTTPS health endpoint in DISCOVERY, verify ONLINE, unplug its network cable, wait for OFFLINE, reconnect, then require ONLINE and a later heartbeat without a service restart. Do this from a local console. A loopback-only run cannot prove WAN recovery. Do not disconnect a shared workstation or an AnyDesk session.

### Windows PowerShell 5.1 device serialization correction

The first installed Panel run failed before the GUI opened. Save-WorkerConfig read device.txt through Get-Content and serialized a provider-decorated object. Its value was the correct UUID. The Go host forwarded the JSON unchanged, so the engine received an object, reported it in health.json and constructed an invalid execution identity. The strict Node comparison correctly rejected it. The original SCM acceptance wrote configuration from its own JSON input, so it did not cover this path.

The source writer now reads plain text with ReadAllText and Trim, validates the UUID and serializes only the string. The harness verifies the original DEMO endpoint, device and protected blob format before replacing anything. Saved config, live health, export, boot marker and upgrade checks require exact identities. The cleanup path restores the in-memory encrypted bytes even if Stop-Service fails. On success it compares SHA-256, checks service status and checks the release process tree. The first failed run recorded no pre-run digest, so retroactive byte equality cannot be proven.

Run the local regression from APP/backend with Windows PowerShell 5.1. It uses isolated test files and mocked service control. The extracted RC3 console host also passed ONLINE, OFFLINE and ONLINE again with the corrected writer and one execution identity. The operator repeated the elevated Panel command successfully. **Cancel Configure without saving** because the immutable installed RC3 writer still has the serialization bug. RC4 includes the corrected writer. See the [RC4 evidence](uae-worker-rc4-evidence.md).

~~~powershell
powershell.exe -NoProfile -File .\uae\acceptance\serialization.test.ps1
~~~

### Reboot and unattended operation

**DEFERRED for RC3** at the developer's request. BeforeBoot recorded the time and identities in rc3-boot-test.json. It made no configuration change, scheduled no task and issued no restart. The operator confirmed that Panel already restored the original protected bytes. CancelBoot verifies the stopped test service, pinned image, identity, retained fixture and unchanged boot, removes only that marker and compares configuration hashes. It will retain an anomalous marker for review. A canceled UAC request cannot confirm cleanup.

Run the following on the original test computer in elevated Windows PowerShell. Stop on any error.

~~~powershell
Set-Location 'D:\projects\DiamondElite\fullproject\UAE\APP\backend'
.\uae\acceptance\remaining.ps1 -Phase CancelBoot
~~~

Reserve cold boot and pre-login tests for a separately approved UAE office window. Use a clean installation, never a copy of the development state. Correlate a new boot with the same device, a new instance, the expected service and engine in Session 0, fresh browser OK and an authenticated heartbeat before first interactive logon. Wait at sign-in without manually starting the service. Missing events or automatic login leave pre-login evidence inconclusive. Record the tested version. Testing RC4 cannot certify RC3.

### Upgrade, rollback and removal

~~~powershell
.\uae\acceptance\remaining.ps1 -Phase UpgradeRollback
~~~

Use a disposable snapshot or the isolated test host. The helper requires the verified residual RC2 directory from the failed registration and no existing rollback pointer. It requests UPGRADE, selects that verified RC2 host for the test, checks a fresh probe, and invokes the RC3 installer. Type INSTALL to consent. It verifies the new RC3 path, performs Admin.ps1 Rollback, verifies RC2 and checks the configuration hash. It restores the original RC3 executable and leaves the service stopped. If either release or prior history differs, stop for review. This test covers a version switch using an existing service. RC2 fresh installation is known to have failed.

After recording the evidence, close the panel. Run from the source directory outside Program Files. Removal deletes all installed DiamondUAEWorker release folders including the leftover RC2 copy, service registration, local state and protected credential. The source worktree, synthetic test database and release archives are separate. Revoke any separately provisioned test key and retain only sanitized exports according to the test retention policy.

~~~powershell
.\uae\acceptance\remaining.ps1 -Phase Remove
~~~

Type REMOVE only when ready for complete removal. The helper checks SCM, registry, release and data directories and remaining worker processes. If deletion is pending, close open Services consoles and recheck before recording a pass.

## Test-count reconciliation

RC2 and RC3 use the same TARS test files. Without RUN_INTEGRATION=true and TEST_DATABASE_URL, the portal provider suite registers one skipped placeholder. Thus the original RC3 unit run counted 116 entries, 115 passes and one skip. Enabling the fixture replaces the placeholder with two tests, enqueue/dedupe/status and provider resolution with a fresh cache. A new isolated PostgreSQL 12 cluster on port 56948 with the schema-only template passed 117/117 with zero skips, failures or cancellations. It was stopped after the run. The separate 50-case RC2 integration run and single installed RC3 scenario are not included in 117.

## Investigation of the five backend failures

The first five failures remain recorded in the RC3 report. A separate targeted rerun passed four of five. Application code and the test suite were left unchanged.

| Area | Finding and reproduction | Suggested correction for the owning team |
| --- | --- | --- |
| CORS | The origin localhost port 3100 was missing from CORS_ORIGINS. Setting the exact origin before loading the test fixed it. | Supply that origin in the test fixture. Avoid widening real origins. |
| Prisma guard | The child inherited the parent's haidara_test URL. The negative test expected an operational database name. A deliberately unreachable loopback URL on port 1 with the expected name produced the required guard rejection. | Explicitly pass the negative test URL to the subprocess. Keep real databases disconnected. |
| Whapi webhook | Configuration is parsed at import. Later process.env changes did not enable the webhook. | Inject test configuration before importing the provider. |
| Whapi provider | The factory reads parsed env.WHATSAPP_PROVIDER. Changing process.env after import left it unconfigured. Both Whapi assertions passed with WHATSAPP_PROVIDER=WHAPI, webhook enablement and the fixture secret set before import. | Use isolated startup configuration and the injected HTTP mock. |
| Index drift | Both individual index renames pass isSafePostgresIndexRename. The fixture joins them without a semicolon. driftPreservesCustomSql splits statements on semicolons and correctly rejects the combined fragment. Adding the missing separator in memory returned true. | Fix the fixture terminator and retain the strict drift validator. |

OpenAPI export fails on the archive DELETE /rows/:rowId route at src/modules/archive/routes/admin/route.ts, response 204. It supplies a JSON Schema object to the Zod transform. Replacing only this object in memory with a Zod void response allowed generation of 423 paths. The generated 204 still included a content block. Check no-content semantics, serialization and the generated document before adopting a permanent archive change. No exported contract was committed. The wider lint and export gates remain open.

## Release boundary

The RC3 inventory found 572 manifest entries plus the manifest itself. The installed files matched, and the original EXE, ZIP and manifest digests were verified. The package contains no observed device or runtime config, profile, database, log, private-key file or known credential pattern. This bounded scan cannot prove absence of all secrets. The harness generates temporary test credentials after installation. The retained encrypted configuration and synthetic test database must never be copied to another environment.

An isolated policy exercise with NODE_ENV=production rejected DEMO and LIVE and returned poll=false for DISCOVERY and LIVE_READ_ONLY. RC3 intentionally includes synthetic-selectors.json, allows local DEMO configuration and preserves existing ProgramData on upgrades. A direct installation has no independent production-environment guard. The following reviewer command returns 2 for production and 0 for pre-live on the verified candidate. It is an offline review gate and cannot prevent someone manually running the installer.

~~~powershell
node .\uae\acceptance\inventory.cjs '..\..\..\Diamond-UAE-Worker-1.0.0-rc.3\payload' pre-live
node .\uae\acceptance\inventory.cjs '..\..\..\Diamond-UAE-Worker-1.0.0-rc.3\payload' production
~~~

Production promotion is blocked. Require an independently reviewed build that excludes synthetic fixtures and DEMO bootstrap, refuses inherited test state, requires an approved HTTPS destination and issues a new dedicated device credential. Revoke test bindings. Never reuse this installation for live access.
