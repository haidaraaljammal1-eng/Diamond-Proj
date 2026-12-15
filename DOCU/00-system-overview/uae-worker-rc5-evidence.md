# Diamond UAE Worker RC5 • offline acceptance • 15 December 2026

**PRE_LIVE_READY_WITH_LIMITATIONS** for authorized observation. All live jobs remain denied. Use the reviewed ZIP for offline tools. Do not install the test candidate in production. No staging, deployment, merge, reboot or real account was used.

Source starts at `dae774af59a5a61a68505eb462694432556ccd1c` on `feat/diamond-uae-worker`. The branch commit contains the [field map](uae-worker-rc5-mapping.md), [prioritized observation checklist](../../APP/backend/uae/discovery/AnyDesk.md) and [blank portal worksheet](../../APP/backend/uae/discovery/portal.template.json). RC4 stays separate.

## Behavior and release boundaries

- The Windows supervisor still runs the TypeScript worker. Only isolated loopback DEMO accepts jobs and only TARS jobs enter the UAE scope. Discovery and read-only reports cannot poll. LIVE is unavailable. The empty profile approval set and exact agreement lookup interface prepare future checks. Neither loads a live adapter. The existing generic providers and Smart Salik implementation remain separate.
- A single authentication routine handles initial login and recovery. It tests existing session state before requesting credentials. The worker chooses SMS preferentially, falls back to email when available and sends once. A leased challenge starts immediately before Send, expires within three minutes and never extends on staff entry. Job, worker, attempt, tenant, portal and random challenge generation are bound in the encrypted envelope. Row locking and conditional writes enforce single consumption. The code is removed on consumption. Verification requires a positive authenticated UI marker. An invalid, expired or interrupted challenge does not permit automatic resend.
- No migration. Existing encrypted OTP fields, account lease, queue, job result and User.tarsEmployeeName suffice. Configure server-only `TARS_OPERATOR_COMPANIES` as a JSON object mapping Diamond user IDs to arrays of authorized operating-company IDs. Missing or malformed assignments grant no ordinary staff access. System administrators retain global access. Notifications require assigned active operators. Distribute assignments consistently across backend instances.
- `tars.operate` handles staff challenges and corrected input. `tars.manage` controls account configuration. Editing the Car-Out employee mapping during a resume requires both, an active employee with one matching company assignment, and a paused create job reporting the missing mapping. The server reloads Diamond state and uses a serializable conditional update for the same job. Failed, uncertain, submitted, superseded or currently waiting-for-OTP jobs cannot be retried through this action.
- Portal creation uses one five-step wizard after Car-Out. The existing public portal-provider state already disables renter OTP. Removed artificial renter handoff in acceptance. Official API history remains intact. Unknown resident and GCC rules, unsupported phone/fuel values and missing mandatory fields block progression.
- `POST /api/v1/tars-worker/jobs/document` accepts a job, worker and fixed slot only. The server checks device, worker scope, account lease, company, job, contract and submission state. It rechecks ownership after loading bytes. No URLs or paths are accepted. Bound metadata, 4 MiB limit, MIME signature, size, hash and canonical base64 checks guard the transfer. Playwright receives a buffer. The buffer is overwritten and the file input cleared in finally. No application-managed temporary document files are created. Browser internals and immutable JS strings cannot be guaranteed to be erased immediately.
- Real storage resolution for a signed contract and current passport/licence attachment is implemented but unreachable through DEMO. No real signed rendering or real upload was tested. The job fixture registry is synthetic only. No confirmed separate ID or driver attachment relation exists. Those business slots remain denied. Do not substitute a different person's document or assume a PDF is accepted.
- Synthetic wizard checks exact matches, attachment counts, summary and a test-only declaration. Portal-specific success and rejection semantics, legally authorized declarations and authoritative lookup remain unverified. Any possible external write with insufficient evidence requires reconciliation. No recovery path blindly replays Submit.

## Verification record

Node 24.18.0, Go 1.25.14 windows/amd64, Playwright 1.63.0, headless shell 1243, Windows PowerShell 5.1 and separate loopback PostgreSQL 12 clusters. Each backend integration file received a fresh database cloned from a schema-only template. Schedulers were disabled. Paths and credentials were disposable. The official-provider test used the repository's offline account fixture. No destructive operation touched an existing database.

| Clean run | Unit | Integration | Result |
|---|---:|---:|---|
| A | 121/121 | 49/50 | Invalid loopback port 9 reached navigation, yielding AUTH_INTERRUPTED instead of SELECTOR_NOT_CONFIGURED. Restricted synthetic profiles to unprivileged ports. |
| B | 121/121 | 50/51 | One Car-Out assertion observed QUEUED. The isolated database recorded attempt 1 with NETWORK_ERROR before intent. The isolated rerun passed. |
| C | 122/122 | 51/51 | All 14 integration files passed. Includes scoped resume, expired session recovery and document denials. |
| D | 122/122 | 53/53 | Final with both fault cases included. Zero failures, cancellations or skips. |

Final integration file counts were Car-Out 1, cross-source ingest 2, fines cycle 1, fines ingest 3, official integration 15, lifecycle cycle 4, create wizard 7, evidence authorization 1, portal login challenge 3, queue 2, UAE device 1, uncertain mutation 2, worker login 5 and worker 6. The four clean summaries were preserved separately. The test scripts used a fresh cluster per run, checked the exact data directory on loopback and stopped PostgreSQL in finally. No deployment database was used.

The RC4 incident observed RUNNING after 69 seconds. This state can persist on heartbeat loss or missing acknowledgement. The original trace is insufficient to identify the cause. RC5 run B had a different persisted state. NETWORK_ERROR is a general pre-intent classification and does not establish a network outage. Added sanitized checkpoint names and error types for synthetic create exceptions. Timing sensitivity remains a risk. No assertion was weakened.

Diagnostic runs are separate. Initial authentication passed 7/7. Initial Car-Out and wizard checks passed 6/6. The employee correction integration test rejected cross-company access with 403, accepted the authorized correction and rejected the repeated resume with 409. The seven-test wizard diagnostic proved zero submit clicks when durable acknowledgement was lost and exactly one when the receipt was lost. Both produced UNKNOWN_OUTCOME with no automatic second claim. The database transport previously returned silently for a stale owner. It now propagates denial from the durable write. The Windows HTTP bundle does not import this transport. The final in-memory test bundle was checked against the released engine digest.

- Backend and frontend typechecks passed. The frontend TARS unit subset passed 32/32. Testing was scoped to TARS and Windows. No repository-wide lint or archive OpenAPI work was attempted.
- Real Next.js, NextAuth and Playwright exercised the global card on dashboard and integration routes in English and Arabic against isolated synthetic API responses. Initial fixture setup required enabling the loopback proxy. An HTTP 409 exposed double JSON serialization of OTP and account updates. The fixed client sends an object once. Final runs tested one input, masked destination, submission, verification pending, expiry, rejection and active status.
- English and Arabic screenshots of synthetic state are outside Git in `Diamond-UAE-Worker-PreDiscovery-review`. English SHA-256 `7fae5e5d5683fac651ca088760bcd72b97ee3c725440adb79c4fdac52dcd2cbe`. Arabic SHA-256 `1c8613b52c4fed5900708d70d720fd8cfe018d611e8c2f4c3a834e72416f8b24`. Neither contains a code.
- The extracted ZIP passed the console host chain 1/1 in 112.214 seconds. A separate 1/1 run in 125.548 seconds used a real protected NextAuth browser with only tars.operate, actual Fastify, the disposable DB, extracted Windows host and synthetic portal. Session listing, stream and OTP POST returned HTTP 200. The browser observed Active after portal verification. Each run recorded nine successes (egress, OTP login, reuse, create, update, return, settle, cancel and fines) and one intentionally uncertain update. The earlier unversioned engine preflight was diagnostic only.
- Each packaged run made five job document requests. Generated synthetic contract PDF, passport and licence PNGs, and two driver PNGs passed through the authenticated API and file inputs. Upload chip totals were checked. Additional tests rejected wrong company, execution, job type, missing slot, finished job, substituted contract, invalid MIME, bad hash, truncation and oversize. An interrupted Playwright upload wiped the retained buffer.
- Go vet and four host tests passed including 16 parallel containment cases. The race detector could not run. cgo is disabled and the explicit cgo attempt found no gcc.
- Setup --verify-only and PowerShell -VerifyOnly passed. All 578 manifest entries verified. Disposable negative tests rejected missing, changed and manifest-tampered content. Windows tar.exe failed to target an Arabic directory. .NET ZipFile extracted successfully into a path with spaces and Arabic text. Native argument tests passed 10 vectors and four invalid paths. Service registration checks were simulated.
- Packaged WinForms Save/Cancel passed with 44 widgets and simulated service restart. Network recovery maintained the same worker instance through ONLINE, OFFLINE and ONLINE. The offline startup, denial, recovery and revocation smoke test passed. Targeted Chromium crash was followed by a successful probe and graceful stop without false completion. PowerShell serialization and restoration tests used disposable state. No RC5 SCM installation, upgrade, elevated Session 0 or pre-login proof. Reboot remains deferred.
- Production inventory refused this candidate. Offline worksheet validation returned incomplete for 16 unreviewed steps, 105 unfilled profile fields and zero configured selectors. An insecure origin was rejected. The discovery-only in-memory bundle check excluded portal flows. No second installer was built.

## Test entry points

From APP/backend, run the following against dedicated synthetic environments. The existing regression.ps1 has historical database and log paths. The actual runs used separate scratch directories, loopback ports and summaries for every cluster. Never target a shared database. The test suite requires the isolated haidara_test schema, RUN_INTEGRATION=true, NODE_ENV=test and matching DATABASE_URL and TEST_DATABASE_URL. Use fresh random process-local signing and encryption secrets, a temporary FILE_STORAGE_DIR and SCHEDULER_ENABLED=false. Do not copy these settings into any operational environment.

- Unit subset used `node --import tsx --test --test-concurrency=1 tests/unit/tars*.test.ts`. For each TARS integration file, run the same command with the file path on its own clean schema and the corresponding fixture settings in uae/regression.ps1.
- With DIAMOND_TEST_PAYLOAD pointing at a disposable verified extraction and DIAMOND_TEST_SCM=false, run `node --import tsx --test tests/uae-packaged.test.ts`. The real staff-browser leg adds DIAMOND_STAFF_BROWSER=true. It starts the isolated backend on 127.0.0.1 port 56961. The synthetic portal listens on loopback port 18787.
- For that leg, run a separate local APP/frontend Next development server on 127.0.0.1 port 56960 with TARS_VISUAL_E2E=1, RBAC_E2E_API_PORT=56961, RBAC_E2E_API_PROXY=true, NEXT_PUBLIC_API_PROXY=true, AUTH_URL=http://127.0.0.1:56960, API_UPSTREAM_URL and NEXT_PUBLIC_API_URL set to http://127.0.0.1:56961, and a fresh random AUTH_SECRET. Never expose this test server externally. The independent bilingual UI fixture uses the same server with `node e2e/tars-session-offline.mjs <outside-repository-output-folder>` instead of the packaged harness. It owns port 56961 for its duration.
- Windows tests used `go vet ./...` and `go test -count=1 -v ./...` in uae with the extracted runtime. From APP/backend use the disposable extraction path as the argument to `node uae/acceptance/network.cjs`, `node uae/smoke.cjs` and `node uae/browser-recovery.cjs`. These tests never require changing the installed service.

## Reproduction and artifacts

Use an isolated Windows build machine in APP/backend. The supplied NODE-LICENSE must match the pinned runtime. Output must be a fresh directory. The standard test build below ran once. Appending `--discovery-only` for a separate fresh build excludes the synthetic engine and selectors, requires HTTPS DISCOVERY and rejects inherited configuration. That path is a health-only packaging option pending separate acceptance.

~~~powershell
npm.cmd run typecheck
node uae/build.cjs ../../../Diamond-UAE-Worker-1.0.0-rc.5 ../../../UAE-build-scratch/NODE-LICENSE
$release = (Resolve-Path ../../../Diamond-UAE-Worker-1.0.0-rc.5).Path
& "$release\Diamond-UAE-Worker-1.0.0-rc.5-win-x64-Setup.exe" --verify-only
node uae/acceptance/inventory.cjs "$release\payload" pre-live
tar.exe -a -cf "$release\Diamond-UAE-Worker-1.0.0-rc.5-AnyDesk.zip" -C "$release\payload" Discovery.md discovery
~~~

| File under Diamond-UAE-Worker-1.0.0-rc.5 | Bytes | SHA-256 |
|---|---:|---|
| Diamond-UAE-Worker-1.0.0-rc.5-win-x64.zip | 160754947 | `2be5668e7ed5b610311a0880d8732171edbbc8fa84c466cd337efaa1447f2c54` |
| Diamond-UAE-Worker-1.0.0-rc.5-win-x64-Setup.exe | 163066627 | `3b574ed49ade84d8cce85331e8d3d0471354171fd8e53c2c9aa1086e49be29bb` |
| Diamond-UAE-Worker-1.0.0-rc.5-AnyDesk.zip | 7830 | `fd176b9f819643200a8a6068387ca53c25b37c57c3db835d72b6e07ab9d98cbe` |
| payload/SHA256SUMS | 77674 | `6284f0f2d1a0a2a0e13ec686596a8cc199549a35c44d8dd2f62058e401becbcb` |

The AnyDesk archive contains offline worksheets only. Use the full extracted test ZIP for bundled Node and Playwright. Follow the [observation checklist](../../APP/backend/uae/discovery/AnyDesk.md). Use a separate approved browser. Never copy a test configuration to the UAE installation.

Remaining release blockers include portal authorization and exact agency semantics, all live selector and file capabilities, reliable success and reconciliation evidence, country-specific fields, additional identity storage, legal approval, signed-document acceptance, Windows installed acceptance and the deferred reboot. The worker-silent hint is local to one backend process and reports a missing recent eligible heartbeat. An inline hint is not proof of device failure. The browser suite did not exercise the contract correction drawer end to end. The protected backend correction route was tested independently.
