# Windows installer correction and RC3 test evidence

14 December 2026. Branch feat/diamond-uae-worker. Parent e772f99d43c6e5fd6689e4a5813a2b1484d1e9a8. Unsigned Windows x64 release 1.0.0-rc.3. Elevated synthetic acceptance passed on release commit f90c5ddb7aec3ff64976779af77dbece2c1ee87a.

## RC2 diagnosis

The elevated operator passed manifest verification and confirmed installation. Windows PowerShell 5.1 reported the exception at the generic exit-code check on Install.ps1 line 43. The source and distributed installer script hashes matched. The failed registration used these arguments.

~~~powershell
$bin='\"'+$dest+'\host.exe\"'
Invoke-ServiceConfig create $name binPath= $bin start= delayed-auto obj= "NT SERVICE\$name"
~~~

The helper forwarded @args to sc.exe. A native argv probe on Windows PowerShell 5.1.19041.6456 received the following two separate path fragments, each containing one literal quote.

~~~text
"C:\Program
Files\DiamondUAEWorker\46f1792e-6655-4e1a-beb7-a44cbd88ecfa\host.exe"
~~~

The obj= value was a single correct argument. RC2 omitted password=. An explicit empty PowerShell string in a diagnostic probe disappeared, leaving a dangling password= option. Virtual accounts require a null password, so RC3 continues to omit the option. See [Microsoft CreateServiceW](https://learn.microsoft.com/en-us/windows/win32/api/winsvc/nf-winsvc-createservicew).

Before RC3 acceptance, sc.exe qc returned 1060. No corresponding service, registry key or ProgramData directory existed. The GUID directory in Program Files held 571 files matching the RC2 manifest plus that manifest. It was left intact. A fresh install uses a new directory. No previous release pointer should be fabricated from that failed attempt.

## Correction

The verified ServiceControl.ps1 uses ProcessStartInfo with UseShellExecute disabled and an explicit command line passed to the system sc.exe. The outer quotes group the path and the escaped inner quotes remain in the registered ImagePath. The service name, account and command verbs are fixed. Create, upgrade and rollback share the same path rules. The rollback pointer uses UTF-8. Recovery, SID configuration, query and removal also use the shared launcher. The synthetic harness uses a separate native argv array for sc.exe start with no path argument.

After installation, upgrade and rollback the installer or admin tool runs sc.exe qc DiamondUAEWorker and checks the path, virtual account, start mode and delayed startup flag using CIM and the registry. A mismatch stops the operation before service start. No service credentials are supplied. The engine reports RC3 and the device-health schema accepts RC1 through RC3. No portal flow or authorization policy changed.

## Test results

- Windows PowerShell 5.1 passed ten native argument vectors on the source helper and on the extracted ZIP. CREATE and CONFIG covered simple, spaced, Arabic and punctuation-containing paths. Four unsafe path inputs were rejected. A separate simulated configuration test covered qc dispatch, the quoted path, account, startup mode and delayed flag.
- A deliberately invalid service name containing a slash ensured no service could be reconfigured. The RC2 config command printed usage and exited 1639. The corrected command reached service lookup and returned 123 for the invalid name. Unelevated create cannot open SCM for writing. These checks do not prove an elevated install.
- The self-extracting installer passed --verify-only. The ZIP passed verification after extraction to a new path containing spaces and Arabic text. All three SHA-256 entries were recalculated for each release. RC2 remained unchanged.
- Windows Forms check constructed 44 widgets. Go vet and host tests passed with the extracted runtime, including DPAPI, Chromium and Job Object checks. TypeScript typecheck and backend build passed. Version validation accepted RC1, RC2 and RC3 and rejected RC4.
- TARS unit command passed 115 cases, skipped one integration-dependent provider test and failed none. No RC3 portal E2E or Session 0 result is inferred from the RC2 report.
- Full backend unit run had 1,144 passes, 5 failures, 3 skips. Failures covered the frontend CORS origin, index rename drift, integration Prisma guard and two Whapi assertions. The three CORS tests passed on a separate rerun with CORS_ORIGINS=http://localhost:3100. The guard test expected a nonzero exit while the parent already used a synthetic database. No unrelated code changed.
- Backend lint reported 112 errors and 7 warnings across the tree, including existing no-undef errors in gate.cjs, validate.cjs and smoke.cjs. OpenAPI export failed with FST_ERR_INVALID_SCHEMA on {"type":"null","description":"Deleted"}. These checks remain unresolved.

## Elevated Windows acceptance on 14 December 2026

**PASS for installation and synthetic service execution.** The operator supplied the elevated console transcript for accept-service.ps1 with the RC3 manifest digest below. The following is a sanitized account of the transcript, correlated with Service Control Manager (SCM), the synthetic database and the PostgreSQL log. Request IDs, query strings, full worker identifiers and raw HTTP logs are excluded.

- Payload verification passed and the operator entered INSTALL. CreateService, ChangeServiceConfig2 and QueryServiceConfig succeeded. Both ACL operations processed one target with zero failures.
- SCM reported WIN32_OWN_PROCESS, AUTO_START (DELAYED), NT SERVICE\DiamondUAEWorker and a quoted host.exe path in the new Program Files release directory. Independent sc.exe qc and qfailure queries confirmed the service and restart delays of 10, 30 and 60 seconds. System event 7045, record 28391, corroborates registration.
- The service decrypted the synthetic credential and used the authenticated loopback Fastify API. The harness observed the service and its Node child in Session 0 and successful headless browser probes. The browser completed the synthetic workflows. This run took place while the administrator was signed in.
- Node reported one packaged scenario passed, zero failed, cancelled, skipped or todo. Scenario time was 163,576.2352 ms and total time 165,151.1429 ms. The harness verified data ACLs and process cleanup, stopped the service and stopped PostgreSQL. The retained service was independently observed stopped with PID 0. Unelevated ProgramData enumeration was denied.
- PostgreSQL logged readiness at 21:38:27.838 and shutdown at 21:41:17.339 local time (UTC+03). A later isolated read-only inspection confirmed 12 job rows, 11 completion audits, one failure audit, three evidence audits and 27 health reports. The cluster was stopped again.

### Console cases in execution order

| Order | Portal | Operation | Observed outcome |
| ---: | --- | --- | --- |
| 1 | TARS | EGRESS_CHECK | SUCCEEDED, synthetic region only |
| 2 | TARS | LOGIN | SUCCEEDED with staff OTP |
| 3 | TARS | LOGIN | SUCCEEDED with session reuse |
| 4 | TARS | CREATE_RENTAL | SUCCEEDED with synthetic renter challenge |
| 5 | TARS | UPDATE_RENTAL | SUCCEEDED |
| 6 | TARS | RETURN_RENTAL | SUCCEEDED |
| 7 | TARS | SETTLE_RENTAL | SUCCEEDED |
| 8 | TARS | CANCEL_RENTAL | SUCCEEDED |
| 9 | TARS | PULL_FINES | SUCCEEDED |
| 10 | SALIK | EGRESS_CHECK | SUCCEEDED |
| 11 | SALIK | PULL_SALIK | SUCCEEDED with OTP |
| 12 | TARS | UPDATE_RENTAL with prior intent | FAILED with expected UNKNOWN_OUTCOME |

The last case passed its safety assertion. It required review and produced no second submission-intent call. No automatic external reconciliation was attempted.

### Restart and forced recovery

The scenario awaited Acceptance.ps1 with both RestartCheck and CrashCheck. The script runs initial validation, orderly restart, forced engine exit, then forced host exit. Four matching authenticated Session 0 checks appeared in the transcript. The device stayed constant. Only short execution suffix prefixes are shown. Times are UTC from audit_logs.

| Phase | Instance prefix | First health | Last health | Count | Result |
| --- | --- | --- | --- | ---: | --- |
| Initial | 0246d404 | 18:38:48.181 | 18:40:38.735 | 15 | PASS |
| Restart-Service | a9102fb6 | 18:40:41.447 | 18:40:43.321 | 2 | PASS |
| Forced Node crash | bf2dd513 | 18:40:47.758 | 18:40:55.131 | 5 | PASS |
| Forced service crash | 4f2f1999 | 18:41:06.872 | 18:41:14.227 | 5 | PASS |

All reports identified RC3 and browser OK. Both crash checks required the old engine PID to disappear, a new execution identity, one Session 0 engine and a fresh authenticated heartbeat. The child recovery health gap was 4.437 seconds. The exact child kill timestamp was not logged. SCM event 7031 record 28392 occurred at 18:40:55.645 UTC and scheduled a 10-second restart. The first new healthy audit followed 11.227 seconds after the event.

## Additional RC3 checks

- The extracted host passed a controlled TCP outage using a temporary authenticated DEMO endpoint. At 18:47:13.131 UTC it was online, at 18:47:14.148 offline, and at 18:47:24.798 online again. The same execution identity and browser OK persisted without a new job. No network adapter was changed.
- The 44-control WinForms dashboard rendered running, stale and stopped fixture states. All seven action tags matched. Configuration rejected non-loopback HTTP, remote DEMO and LIVE. This exercise used isolated ProgramData and simulated service state.
- The [follow-up checklist](uae-worker-rc3-followup.md) tracks remaining elevated tests, test discrepancies and release restrictions. The developer-only scripts are outside the RC3 runtime. At this stage RC4 had not been built.

### Operator follow-up

The operator reported PASS on all seven installed buttons (Start, Stop, Restart, Test API, Test browser, Export ZIP and Configure). The RC3 Configure check used cancel. Saving is covered separately by the [RC4 packaged dialog test](uae-worker-rc4-evidence.md). Controlled listener loss and recovery, sanitized diagnostic export, protected configuration restoration and process cleanup passed. BeforeBoot preparation passed. RC3 cold boot and execution before interactive sign-in are **DEFERRED** pending an office maintenance window. No physical WAN interruption is claimed.

## Release hashes

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| Diamond-UAE-Worker-1.0.0-rc.3-win-x64-Setup.exe | 163046295 | 2488931f6cbaf9ffcf881afe396cac1e1afdb5b2d34e5fad27d1c2aac0d854b0 |
| Diamond-UAE-Worker-1.0.0-rc.3-win-x64.zip | 160734615 | b8541b42ff64917669d51a52113f4812486c4c57ff746cc493ec348740326bdb |
| payload/SHA256SUMS | 77104 | ddf4d2ceeb6f13bb1ca4b4393b0b81a461bb55b3d9a7e9da4412deafbffd77bd |

## Commands

From APP/backend with [build prerequisites](uae-worker.md) and a fresh output directory, run the following.

~~~powershell
.\uae\installer.test.ps1
node uae/build.cjs ../../../Diamond-UAE-Worker-1.0.0-rc.3 ../../../UAE-build-scratch/NODE-LICENSE
& '..\..\..\Diamond-UAE-Worker-1.0.0-rc.3\Diamond-UAE-Worker-1.0.0-rc.3-win-x64-Setup.exe' --verify-only
~~~

For reproduction only on a fresh machine without a registered service, use elevated 64-bit Windows PowerShell with the dedicated test cluster stopped. Confirm INSTALL only after verifying the release. The harness performs forced recovery tests on the new synthetic service and retains the installation for inspection.

~~~powershell
Set-Location 'D:\projects\DiamondElite\fullproject\UAE\APP\backend'
.\uae\accept-service.ps1 -Payload '..\..\..\Diamond-UAE-Worker-1.0.0-rc.3\payload' -Expected 'ddf4d2ceeb6f13bb1ca4b4393b0b81a461bb55b3d9a7e9da4412deafbffd77bd'
sc.exe qc DiamondUAEWorker
~~~

Require a quoted host.exe path in the new GUID directory, NT SERVICE\DiamondUAEWorker and delayed automatic start. Repeat the check after upgrade and rollback on a disposable snapshot. Live access remains disabled.
