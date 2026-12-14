# Diamond UAE Worker 1.0.0-rc.4

15 December 2026 | Windows x64 | unsigned internal release | feat/diamond-uae-worker | baseline 91980bce92f7e11931368ff4e9bd7bf373ae5a64

**PRE_LIVE_READY_WITH_LIMITATIONS** for supervised synthetic validation and authorized manual discovery only. No live portal access, deployment or approval for unattended work. Production promotion remains blocked. [RC3 evidence](uae-worker-rc3-evidence.md) and [remaining administrator checks](uae-worker-rc3-followup.md) are separate.

## Startup and retained installation

| Check | Synthetic prototype 0.2.0-svc-demo | RC3 |
| --- | --- | --- |
| Startup | SCM delayed auto, Go svc.Run | SCM delayed auto, Go svc.Run |
| Identity | DiamondSyntheticDiagnosticsDemo under LocalService | DiamondUAEWorker under NT SERVICE\DiamondUAEWorker |
| Recovery intervals | 5, 10, 30 seconds with 60-second reset | 10, 30, 60 seconds with 86,400-second reset |
| Workload | Synthetic diagnostics | Go supervises Node and headless Chromium with a Windows Job Object |

Comparison used install.ps1 and the service source in diamond-windows-service-candidate-1c18017f.zip, RC3 service code, ServiceControl.ps1 and installed sc.exe qc. RC3 uses explicit native quoting and verifies the registered path and delayed flag. Neither service needs a login-triggered task or AnyDesk. The developer's earlier boot observation concerns the prototype. RC3 Session 0 execution after installation is established. **RC3 reboot and pre-login execution are DEFERRED**, as are RC4 cold boot and pre-login checks. A service restart cannot establish pre-login operation.

The operator reported all seven RC3 Panel actions, endpoint recovery, diagnostic export, encrypted configuration restoration and process cleanup passed. BeforeBoot only wrote the marker. It left the original configuration in place. The service was stopped when inspected. Windows canceled the elevation request before CancelBoot could run. Marker removal, final protected-file verification, installed upgrade, rollback and complete uninstall remain pending. The cancellation regression passed on temporary data, including repeated cancellation, retaining a mismatched marker and unchanged encrypted bytes. Do not copy lab state to the UAE office PC.

## RC4 results

- The packaged Config.ps1 matches the source correction in ca4cd55. ReadAllText and Trim yield a validated primitive UUID. Windows PowerShell 5.1 reproduced the old provider wrapper, rejected invalid IDs and verified restoration on network and service-stop failures. Strict Node equality remains in force.
- The unmodified extracted Dashboard.ps1 created 44 controls. The test invoked its actual WinForms configuration dialog, filled the masked field with a disposable credential and clicked Save and restart service. Cancel left saved bytes unchanged. The isolated test redirected ProgramData and simulated SCM state and restart. The packaged console host decrypted the saved credential and authenticated. Elevated RC4 service registration and actual SCM restart from Save are unverified.
- During the first RC4 dialog run the service API simulator was ONLINE at 23:11:44.696 UTC on 14 December, OFFLINE at 23:11:45.716 and ONLINE at 23:11:56.474. The execution identity stayed constant. A separate smoke test covered unavailable startup, denied credentials, successful authentication and revocation. Physical WAN interruption is pending.
- The compatibility run used the same encrypted file in RC2, RC3, RC4, RC3 and RC2 console hosts. Every launch produced fresh authenticated health, browser OK, unchanged device, a distinct execution ID and a byte-identical config. No installed version was switched.
- The packaged console host, loopback Fastify, disposable PostgreSQL and fixed fake portal passed 1/1 in 136.138 seconds. Eleven successful operations covered TARS and Salik egress, OTP login, session reuse, five rental operations, fines and Salik. The twelfth operation was the expected UPDATE_RENTAL UNKNOWN_OUTCOME. The browser crash test observed a failed job, successful subsequent probe and shutdown without false completion.
- TARS unit tests passed 117/117. The first integration run passed 46/50 across 14 files. The first create-rental test observed RUNNING after 69.063 seconds, then three assertions failed. On a new isolated database that file passed 5/5 unchanged, including the first wizard in 8.182 seconds. Timing sensitivity is possible. The cause was not established. Both results are retained. The test clusters were stopped.
- Go vet and all four host tests passed, including 16 parallel containment cases and the extracted discovery engine. The race detector requires cgo and a compatible C compiler unavailable in this environment.
- Installer tests passed 10 native argument vectors, four invalid paths, the native sc.exe parser probe and simulated registration checks. Both the EXE and ZIP verified, including extraction to a path with spaces and Arabic letters. Separate incomplete copies rejected a wrong digest, missing files, an extra file and altered Config.ps1.
- The inventory checked 576 RC4 manifest entries. A separate two-step build reproduced the same manifest digest and all 576 files. All five companion toolkit files matched the payload. No known credential patterns or prohibited runtime files were found. This bounded scan cannot certify arbitrary secret absence. The production review returned 2 as required. DEMO and synthetic selectors are present. Upgrades can preserve local test credentials. Never promote these binaries or their ProgramData to production.
- The offline discovery tool generated an identical blank template, recognized 18 outstanding steps and rejected a malformed worksheet. The selector validator reported zero configured CSS selectors and returned incomplete. No real selector, portal, OTP sequence or UAE egress was verified. The server allowlist accepts RC1 through RC4. DISCOVERY reports device health only. Live automation stays disabled.

## Wider backend checks

Typecheck and backend build both exited 0. The backend unit command used the npm test patterns with Node test concurrency capped at three, fixture CORS and mocked provider settings supplied before module load, and unreachable loopback database URLs. It reported 1,148 passed, one failed and three skipped. The outstanding index-rename drift fixture is missing a statement separator. ESLint reported 112 errors and seven warnings, including existing worker script globals. The [archive OpenAPI issue](uae-worker-rc3-followup.md) remains open. No archive or unrelated application fixes are included.

## Release verification

All sizes are bytes. Obtain hashes through a trusted channel. The RC2 and RC3 EXE, ZIP and manifest digests were also rechecked against their original release lists.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| Diamond-UAE-Worker-1.0.0-rc.4-win-x64-Setup.exe | 163052095 | 4eddfc898cb209fb2053afbd0fe0c644e0695bdba0ac4f9eaa34873aa65c8bde |
| Diamond-UAE-Worker-1.0.0-rc.4-win-x64.zip | 160740415 | 2ee0348fef0ff189a2d8eb57b35f4f46e375e45ebf641baf4296ddcd6f2c497e |
| payload/SHA256SUMS | 77483 | beb13ba0ac1de232ae1cb4ad4c50a8545519ae1455350e60696f648683d7f49d |
| Diamond-UAE-Worker-1.0.0-rc.4-AnyDesk.zip | 6113 | bc18645569d7b68a7ebb6965ae0d52834bda9ed3a4429e3716d537425328dff1 |

The full portable ZIP includes the complete offline toolkit and runtime. For the attended session use discovery/AnyDesk.md inside a disposable verified extraction. The small companion ZIP is the same worksheet, checklist and CLI for advance review. It omits the runtime. Neither tool grants access. Keep the operator in control and stop sharing for authentication and personal data. No service installation is required for manual observation.

## Reproduction on a Windows build machine

From APP/backend with Node v24.18.0, Go 1.25.14, installed lockfile dependencies and Playwright 1.63.0 headless shell 1243, choose a fresh output directory. The trusted digest below is specific to the published files. Rebuilds can differ in timestamps.

~~~powershell
$out = '..\..\..\Diamond-UAE-Worker-1.0.0-rc.4'
node uae/build.cjs $out ../../../UAE-build-scratch/NODE-LICENSE
tar.exe -a -cf "$out\Diamond-UAE-Worker-1.0.0-rc.4-AnyDesk.zip" -C "$out\payload" Discovery.md discovery
~~~

For this published build, in the same backend folder with $out set as above, verify before use.

~~~powershell
$exe = Join-Path $out 'Diamond-UAE-Worker-1.0.0-rc.4-win-x64-Setup.exe'
if ((Get-FileHash $exe).Hash -ne '4eddfc898cb209fb2053afbd0fe0c644e0695bdba0ac4f9eaa34873aa65c8bde') { throw 'Wrong installer' }
& $exe --verify-only
if ($LASTEXITCODE) { throw 'Setup verification failed' }
$zip = "$out\Diamond-UAE-Worker-1.0.0-rc.4-win-x64.zip"
if ((Get-FileHash $zip).Hash -ne '2ee0348fef0ff189a2d8eb57b35f4f46e375e45ebf641baf4296ddcd6f2c497e') { throw 'Wrong ZIP' }
$copy = Join-Path $env:TEMP ('Diamond RC4 ' + [guid]::NewGuid())
Expand-Archive -LiteralPath $zip -DestinationPath $copy
& "$copy\Install.ps1" -Expected beb13ba0ac1de232ae1cb4ad4c50a8545519ae1455350e60696f648683d7f49d -VerifyOnly
node uae/acceptance/inventory.cjs "$out\payload" pre-live
powershell.exe -NoProfile -File .\uae\acceptance\serialization.test.ps1
powershell.exe -NoProfile -File .\uae\installer.test.ps1 -Payload $copy
powershell.exe -NoProfile -STA -File .\uae\acceptance\panel.test.ps1 -Payload $copy
node uae/acceptance/network.cjs "$copy"
node uae/smoke.cjs "$copy"
node uae/browser-recovery.cjs "$copy"
$env:DIAMOND_TEST_PAYLOAD = $copy
go -C uae vet ./...
go -C uae test -count=1 -v ./host
~~~

For the cross-version test, append --compat followed by the paths of verified disposable RC2 and RC3 extractions to the network.cjs command. Keep originals immutable. Run browser fault injection only on an isolated test machine with the fake portal port free.
