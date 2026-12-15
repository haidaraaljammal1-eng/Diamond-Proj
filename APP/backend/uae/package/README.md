# Diamond UAE Worker 1.0.0-rc.6

Unsigned internal Windows x64 pre-live build. Use an isolated acceptance machine. Keep normal UAC, execution policy, endpoint protection and certificate verification enabled. A checksum detects changes only when obtained independently from the publisher. Never run an untrusted installer.

The standard RC5 candidate is for internal synthetic acceptance. If build.json has discoveryOnly set to true, only HTTPS DISCOVERY health reporting is included. This variant requires fresh enrollment and contains no portal execution engine. The DEMO instructions below apply only to the internal test candidate.

## Manual discovery

For authorized observation only, extract a disposable copy of the verified ZIP and follow discovery/AnyDesk.md. The operator controls the separate browser. Never copy a lab configuration to an office PC. Delayed startup is configured. Cold boot and pre-login acceptance are deferred to a separate UAE maintenance window.

## Installation

1. Obtain the release hashes through a trusted channel. Check the EXE or ZIP with Get-FileHash -Algorithm SHA256. Use 64-bit elevated Windows PowerShell. Launch the verified Setup.exe or extract the verified ZIP to an empty local folder and run .\Install.ps1 -Expected <trusted SHA256SUMS digest>. Use -VerifyOnly to validate without installation. Stop on any signature or policy failure.
2. Enter INSTALL to consent. Record the displayed admin utility path and device UUID. Have the Diamond administrator provision a dedicated revocable tars.worker key and authorize that UUID, key prefix, mode and company on the server. No enrollment endpoint exists.
3. Enter the complete /api/v1/tars-worker HTTPS URL and DISCOVERY. Paste the credential only into the masked prompt. Windows is configured to start the service independently of login. Keep AnyDesk closed during acceptance.
4. From the installed directory run .\Admin.ps1 Status and .\Admin.ps1 TestAPI. Require a fresh ONLINE heartbeat, browser OK and a running service. UNVERIFIED means no region proof. Portal sessions exist only inside DEMO. Counters cover this engine instance.

## Registration checks

After installation, upgrade or rollback, inspect the sc.exe qc output. The binary path must be a single quoted absolute path to the selected host.exe. The account must be NT SERVICE\DiamondUAEWorker with delayed automatic startup. The installer checks these fields before starting the service. It supplies no password for this virtual account.

If RC2 left only a GUID folder in Program Files, a fresh install stages a separate directory. Do not select the old copy for rollback. If a service or ProgramData configuration already exists, inspect it before running fresh acceptance.

## Administration

Run .\Dashboard.ps1 from elevated Windows PowerShell for the native maintenance window. It shows the latest service snapshot, CPU samples, memory, disk, engine counters, portal session and recent activity. Browser runs an interactive test. Test API checks for a new service heartbeat. Configuration replaces the current credential and restarts the service.

Admin.ps1 supports Status, TestAPI, Configure, Browser, Export, Start, Stop, Restart, Rollback and Remove. Browser tests the administrator session. Use the service heartbeat for the separate Session 0 check. Export writes Diamond-status.zip under the administrator's TEMP. Share only reviewed sanitized output. Never export config, profiles or service state directories.

Upgrade by running the next verified installer. The previous binary path is retained under Program Files. Use the installed Admin.ps1 Rollback to switch back after checking the previous release's integrity. Reconfigure if the credential has changed. For removal, revoke the API key, remove the backend binding and run Admin.ps1 Remove from outside the installation directory. Type REMOVE to erase installed releases, credentials and state. Remove separately exported bundles according to policy.

## Scope

DISCOVERY supports health reporting and offline inspection of manually recorded selectors. LIVE_READ_ONLY has an empty allowlist until selectors are verified. LIVE is unavailable. DEMO accepts only a loopback synthetic test backend and fixed fake portal at http://127.0.0.1:18787. Only company-bound jobs prefixed uae-demo: are eligible. Supported synthetic flows include egress, login, staff login OTP, session recovery, create, update, return, settle, cancel, and fines. The fixture selectors cannot authorize live operations. UNKNOWN_OUTCOME requires manual reconciliation. Never retry a possible submission without an authoritative review. Synthetic region results provide no UAE evidence. No customer data, live portal credentials or business operations are permitted.

Runtime includes Go and x/sys, Node 24.18.0, Playwright 1.63.0 and Chromium headless shell revision 1243, ExcelJS, Zod and dotenv. Build and dependency versions are listed in build.json. See licenses, Playwright LICENSE and ThirdPartyNotices files and Chromium distribution notices. Chromium project credits are available at https://www.chromium.org/credits/.
