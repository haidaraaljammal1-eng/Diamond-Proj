# Diamond UAE Worker RC2 acceptance evidence

14 December 2026. **NOT_READY** for office deployment. Internal Windows x64 build 1.0.0-rc.2, unsigned. Branch feat/diamond-uae-worker started at tars-work 91980bce92f7e11931368ff4e9bd7bf373ae5a64. RC1 source 0cfb6a10e6a9fdcbd4c70001b76c020ab6bc709b is the parent of this change.

## Scope of verification

Interactive Windows x64 developer account without elevation. Tests used local synthetic records and a separate PostgreSQL 12 cluster on 127.0.0.1 port 56944. The developer's Fastify test server owns all job data. The test runner created random secrets in memory. The packaged process used DPAPI, its own Node and browser and a child PATH restricted to Windows System32. The development computer has compilers, Node and PostgreSQL. Independence on a clean office image still needs verification.

The ZIP and self-extracting installer use the same payload. The manifest contains the Go host, Node 24.18.0, Playwright 1.63.0, Chromium headless shell 1243, the bundled execution engine, licenses and administration files. build.json records dependency versions, engine hash, package lock hash and all nine registered flow modules.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| Diamond-UAE-Worker-1.0.0-rc.2-win-x64-Setup.exe | 163044845 | 65ae1ad49e91941969486e6869d2a14dbec95c62ef2dd5213647acde11d05f78 |
| Diamond-UAE-Worker-1.0.0-rc.2-win-x64.zip | 160733165 | 26ddaad88134e319b1019282d4e2a98b05e237febd4d44c80d32a2513f745201 |
| payload/SHA256SUMS | 77019 | 5e160aa204970e5c783694611099fc8eb19223d79a864ad2a8d5587273cba194 |

## Regression

uae/regression.ps1 checked the data directory against the dedicated local cluster, archived each previous synthetic database under a random name and cloned a schema-only template into haidara_test before every suite. Only legacy tests use the isolated fixture switch. The dedicated device test and packaged test exercise the actual authentication policy. The 15 integration foundation cases use the offline Stripe account fixture.

The first summary parser stopped after the 117 unit tests passed because Windows PowerShell misread a non-ASCII marker. After correcting that parser, the first complete run passed 117 unit and 50 integration tests. A targeted seven-test transport and context run also passed. It included missing intent acknowledgement, HTTP destination rejection and browser isolation. Those seven are not added to the total.

After the transport changes and expanded device assertions, a separate complete regression run passed all 117 unit and 50 integration tests with zero failures, cancellations or skips. The device test covered stale instances, wrong attempts, a missing or mismatched submission intent, lease expiry, duplicate completion, the kill switch, cross-company claims and key revocation.

| Final run | Passed / executed |
| --- | ---: |
| TARS unit | 117 / 117 |
| Car-Out | 1 / 1 |
| Cross-source ingestion | 2 / 2 |
| Fines cycle | 1 / 1 |
| Fines ingestion | 3 / 3 |
| Integration foundation | 15 / 15 |
| Lifecycle | 4 / 4 |
| Portal create wizard | 5 / 5 |
| Evidence authorization | 1 / 1 |
| Login OTP persistence | 3 / 3 |
| Queue | 2 / 2 |
| UAE device policy | 1 / 1 |
| Uncertain mutation | 2 / 2 |
| Worker login | 4 / 4 |
| Worker DB and HTTP | 6 / 6 |

The fake portal cases are included in the integration totals. The five create wizard checks, one Car-Out case and four login cases passed. These cover receipts, required fields, existing rental references, dry-run, OTP, session reuse, invalid OTP and timeout. The worker suite also exercised fake egress over DB and HTTP. Fines tests exercised Excel ingestion and duplicate handling. No live portal evidence was collected.

## Packaged executable

The final ZIP was extracted with .NET ZipFile to an empty path containing spaces and Arabic characters. The native EXE passed --verify-only. The ZIP passed Install.ps1 -VerifyOnly. Changed file, extra file, missing file and altered manifest were rejected in a disposable copy. Dashboard.ps1 -Check created 44 WinForms controls. No elevated dashboard actions were performed.

tests/uae-packaged.test.ts launched the extracted host.exe --console-demo process. It exercised the same Go child startup, DPAPI, Job Object and bundled engine used by the service. A real Fastify listener, queue, database and fixed fake portal at 127.0.0.1 port 18787 were used. The scenario passed in 151.399 seconds with zero skipped tests. The following lines summarize database observations in order.

~~~text
EGRESS_CHECK TARS SUCCEEDED
LOGIN TARS SUCCEEDED staff OTP
LOGIN TARS SUCCEEDED session reused
CREATE_RENTAL TARS SUCCEEDED synthetic renter challenge
UPDATE_RENTAL TARS SUCCEEDED
RETURN_RENTAL TARS SUCCEEDED
SETTLE_RENTAL TARS SUCCEEDED
CANCEL_RENTAL TARS SUCCEEDED
PULL_FINES TARS SUCCEEDED
EGRESS_CHECK SALIK SUCCEEDED
PULL_SALIK SALIK SUCCEEDED OTP
UPDATE_RENTAL TARS FAILED UNKNOWN_OUTCOME (expected prior intent)
~~~

The test checked sanitized evidence content, submission intent, the fake rental reference, positive ingestion counts, health counters, absence of the test key in health and clean pipe shutdown. The last case preserved the need for manual reconciliation. It did not resolve an external transaction. The synthetic renter challenge uses the isolated OTP mailbox, pending authorized verification of the real sequence.

The first staged run passed. The first archive run timed out during PULL_SALIK after ten successful jobs and HTTP 429 responses. Request spacing of 800 ms and bounded cooldown were added without changing backend limits or replaying mutations. The paced archive passed the twelve-job scenario, but its reused staging folder contained Windows cache data under an unexpanded SystemDrive path. That archive was rejected. The host now supplies SystemDrive and ProgramData, and the build checks for database files and unexpanded directories. Only the fresh rebuild and its separate passing run are identified above.

## Windows and runtime checks

- Strict backend TypeScript and Go vet passed. Go 1.25.14 host tests passed including DPAPI, authenticated health, browser startup, process containment and bounded backoff.
- CGO_ENABLED=1 go test -race ./... failed to build because gcc was unavailable. No race-detector coverage. Three rounds with four parallel workers passed all 48 containment subtests with 10,000 delay checks each.
- The extracted runtime smoke test started offline, observed 403, recovered to ONLINE with browser OK, then observed access denial after revocation. No key in the status file. DISCOVERY did not poll even when the test API offered work.
- uae/browser-recovery.cjs used the extracted host and local HTTP stubs. The test stopped only its own Chromium process during a synthetic probe. The job failed, the next probe completed successfully and closing stdin during the third probe exited cleanly without a false success.
- Service installation, virtual account permissions, Session 0 browser and DPAPI access, operation before login, actual service recovery, reboot, network interruption, service shutdown during work, orphan checks, RC1 upgrade, rollback and complete uninstall remain unverified. Invalid Authenticode signature handling and ordinary user access on a fresh machine also require acceptance.

## Reproduction on the development host

From APP/backend with dependencies installed as described in uae-worker.md, use a fresh target and a disposable ZIP extraction for executable tests. Build outputs include timestamps. Rebuilding can change their digests.

~~~powershell
node --max-old-space-size=4400 node_modules/typescript/bin/tsc --noEmit
go -C uae mod download
node uae/build.cjs ../../../Diamond-UAE-Worker-1.0.0-rc.2 ../../../UAE-build-scratch/NODE-LICENSE
$env:DIAMOND_TEST_PAYLOAD = (Resolve-Path '.\disposable-extracted-copy').Path
Push-Location uae
go vet ./...
go test -count=1 -v ./host
go test -count=3 -parallel=4 ./host
Pop-Location
node uae/smoke.cjs $env:DIAMOND_TEST_PAYLOAD
node uae/browser-recovery.cjs $env:DIAMOND_TEST_PAYLOAD
~~~

Use the existing dedicated cluster only. The regression script needs it running. The administrator acceptance script needs it stopped. Neither is required on office computers.

Open elevated 64-bit Windows PowerShell on this isolated developer machine with no DiamondUAEWorker service installed. Verify the trusted package digest, review the script, then run the following and type INSTALL only after confirming the installation target.

~~~powershell
Set-Location 'D:\projects\DiamondElite\fullproject\UAE\APP\backend'
.\uae\accept-service.ps1 -Payload '..\..\..\Diamond-UAE-Worker-1.0.0-rc.2\payload' -Expected '5e160aa204970e5c783694611099fc8eb19223d79a864ad2a8d5587273cba194'
~~~

The harness stages the service, checks ACLs, runs synthetic cases through SCM, checks Session 0, restarts the service and forces test child and service crashes. It checks cleanup after shutdown and retains the installation for inspection. Complete Acceptance.md on disposable Windows snapshots with an approved persistent endpoint for reboot and network tests. Use Admin.ps1 Remove with explicit consent after testing. No physical network disconnect or reboot was performed here.

## Live constraints

Live work remains blocked. Only DEMO can claim synthetic jobs. DISCOVERY and LIVE_READ_ONLY report health with no portal job authorization. No region was verified. Obtain written authorization, verify UAE access, review the real login, human verification, OTP and session behavior, collect sanitized selector evidence, review mutation boundaries and perform separate approved acceptance before considering live activation. Follow Discovery.md.
