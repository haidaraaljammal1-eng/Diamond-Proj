# RC6 acceptance install

Use `Diamond-UAE-Worker-1.0.0-rc.6-acceptance`. Do not replace the existing RC6 lab or discovery folders.

## Staging prerequisites

- Isolated Contabo staging runs the backend from commit `c0e95d0` or later, with device version `1.0.0-rc.6` accepted.
- `TARS_PORTAL_ENABLED` stays off until the read-only grant is issued.
- `TARS_ELITE_BASE_URL` is `https://tars.rta.ae` only on that host.
- The worker API is HTTPS. DEMO mode and `http://127.0.0.1` are rejected by this package.
- A read-only job carries `acceptance.purpose = READ_ONLY_ACCEPTANCE` for this device, company and origin. Without that grant, login and lookup are refused.
- Create, update and close code is in the package and returns `REAL_MUTATION_NOT_AUTHORIZED` until `reviewedProfiles` contains a reviewed hash. That list is empty.

## Install

1. Compare `SHA256SUMS` with the published hashes.
2. Run `Diamond-UAE-Worker-1.0.0-rc.6-acceptance-win-x64-Setup.exe --verify-only`.
3. On the office PC, run the setup elevated and type `INSTALL` when asked. This stops the existing service, records its host path in `previous.txt`, and points the service at the new folder. It does not reboot.
4. If `ProgramData\DiamondUAEWorker\config.json` has Mode `DEMO`, installation stops. Remove that configuration through maintenance before continuing.
5. `Admin.ps1` accepts `DISCOVERY` or `LIVE_READ_ONLY` and an HTTPS worker URL. `Dashboard.ps1` does not offer DEMO.
6. Enroll the device id from `device.txt`. Confirm the heartbeat version and browser OK in Session 0.
7. Rollback is the preserved RC5 setup, or the host path stored in `previous.txt`, installed again through the same elevated script. Do not delete the RC6 lab package.

Read-only login still needs the server grant. Mutations stay off.