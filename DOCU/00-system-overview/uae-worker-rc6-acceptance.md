# RC6 office acceptance procedure

This procedure does not authorize live RTA access. `reviewedProfiles` is empty. Real create, update, upload, declaration and Close Contract stay denied until a reviewed profile hash is added after RTA and company approval.

## Package check

From the release folder:

```powershell
Get-FileHash .\Diamond-UAE-Worker-1.0.0-rc.6-win-x64.zip -Algorithm SHA256
Get-FileHash .\Diamond-UAE-Worker-1.0.0-rc.6-win-x64-Setup.exe -Algorithm SHA256
```

Compare both with `SHA256SUMS` in the same folder. Then:

```powershell
.\Diamond-UAE-Worker-1.0.0-rc.6-win-x64-Setup.exe --verify-only
```

Use the discovery ZIP (`-discovery`) on the office PC. It rejects DEMO and does not contain the synthetic selector file.

## Service install

Run the setup elevated on the office computer. Do not install it on the development machine in this assignment. Confirm the service account can start before login (Session 0). Do not reboot the development computer.

## Staging backend

Deploy the matching backend to the isolated Contabo staging host before enrollment. The device registry must accept version `1.0.0-rc.6`. Set `TARS_ELITE_BASE_URL=https://tars.rta.ae` only on that host. Leave `TARS_PORTAL_ENABLED` off until the acceptance grant is recorded. Do not copy DEMO configuration.

## Enrollment and API

Enroll the device with the staging API key. The heartbeat version must be `1.0.0-rc.6`. Confirm egress from the UAE office path. A failed egress blocks later jobs.

## Staff OTP

Start a LOGIN job. The worker may select mobile OTP, then Send OTP once. Enter the code in the Diamond staff card. Resend stays under the portal countdown. The worker must not send a second SMS by itself. Dashboard heading plus logout is required. The URL alone is not success. There is no renter OTP.

## Read-only verification

Issue a server grant with `purpose: READ_ONLY_ACCEPTANCE` for this device, company and `https://tars.rta.ae`, limited to `LOGIN`, `EGRESS_CHECK` and `LOOKUP_AGREEMENT`. Search the exact agreement number, including leading zeros. The DID must come from the portal href. Lookup must not open the create wizard, upload a file, or toggle the declaration.

## Mutations

Do not run create, update or Close Contract until RTA permission, company authorization and a reviewed profile hash exist. Dry-run is not a substitute. Additional drivers and damaged vehicles stay on `MANUAL_TARS_COMPLETION`. Close Contract is mapped to RETURN_RENTAL (Car-In), once. SETTLE_RENTAL must not submit Close Contract. See [uae-worker-rc6-lifecycle.md](./uae-worker-rc6-lifecycle.md).

## Recovery

OTP timeout logs the session out and requires a new challenge. `UNKNOWN_OUTCOME` and `PORTAL_CONFIRMATION_UNAVAILABLE` are not success and must not be retried automatically. After reboot, the service should start and reuse a still-valid session before asking for OTP again.

## Upgrade, rollback, uninstall

Install RC6 over the previous service only after the hashes match. Roll back by installing the preserved RC5 setup. Uninstall with the package uninstall path. Do not delete the RC4 or RC5 release folders.