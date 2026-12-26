# UAE field validation playbook

Supervised office test only. This plan does not authorize live mutations, financial activation, or unattended portal jobs.

Installed worker today: `1.0.0-rc.6.1.2`. Candidate package: `1.0.0-rc.6.1.4-acceptance`. Backend must keep accepting `1.0.0-rc.6.1.2` until the office heartbeat shows `1.0.0-rc.6.1.4`.

Do not use Windows Task Scheduler, delayed reboot jobs, or unattended overnight runs. Phases 7/8 lost cleanup when a scheduled or canceled elevation step never ran. Every grant, login, and cleanup in this playbook is started and closed by the operator in the same session.

## 0. Preconditions

- Staging or supervised host only. Operational production flags stay off until a later owner decision.
- `SALIK_READ_ENABLED`, `SALIK_FINANCIAL_INGEST_ENABLED`, `SALIK_FINANCIAL_ATTACH_ENABLED`, and `TARS_PORTAL_ENABLED` start **off**.
- `reviewedProfiles` stays empty. `portalConfirmationReady()` stays false.
- Record package hashes from the Phase 16 acceptance folder before any transfer. This assignment does not install or copy files to the UAE computer.
- Use ELITE for the first Salik and TARS read. UNIQUE stays isolated.

## 1. Upgrade and heartbeat

1. Compare Setup.exe, ZIP, and `SHA256SUMS`.
2. Run `Setup.exe --verify-only` on the machine that holds the package. Do not install from this playbook until the owner authorizes the office visit.
3. After an authorized in-place upgrade, confirm the service starts in Session 0, `device.txt` is unchanged, and encrypted configuration is preserved.
4. Confirm heartbeat version `1.0.0-rc.6.1.4` and browser OK.
5. If heartbeat fails, roll back with the preserved previous host path. Do not delete the earlier acceptance folder.

## 2. ELITE Salik read and feed diagnostics

Enable `SALIK_READ_ENABLED` only for the supervised window.

1. Run one ELITE Salik read.
2. Record each feed: trips, pending, parking, violations. A failed or stale feed must stay diagnostic, not financial.
3. Confirm `COUNT_MISMATCH`, dry-run, and retained merged rows do not enter ingest.
4. Confirm UNIQUE is not read in the same grant.

Keep financial ingest and attach **off** during this step.

## 3. Official reference and timestamp validation

On the cached ELITE snapshot only:

1. Compare pending `رقم العملية` and posted `رقم الرحلة` with the portal.
2. Confirm occurrence timestamps are Dubai-local and not rewritten to midnight unless the feed is date-only parking.
3. Confirm official zero remains visible in Salik history and does not create a liability.
4. Confirm a missing amount stays distinct from zero.

## 4. Financial attachment prerequisites

Do not enable attach until all of these are true:

- Ingest flag can be enabled independently.
- Per-company `financialEffectiveAt` is set by the owner.
- No historical automatic backfill is requested.
- Staff understand there is no automatic collection.

If the owner later authorizes a controlled attach window, enable ingest first, then attach, for ELITE only, and only for events on or after `financialEffectiveAt`. Turn both flags off at the end of the window.

## 5. TARS login, employee OTP, and session

1. Issue a time-limited `READ_ONLY_ACCEPTANCE` grant for this device, ELITE, and `https://tars.rta.ae`, operations `LOGIN`, `EGRESS_CHECK`, `LOOKUP_AGREEMENT`.
2. Start LOGIN. Enter the employee OTP in the Diamond staff card. The worker must not send a second SMS by itself.
3. Confirm dashboard heading plus logout. URL alone is not success.
4. Reuse the session, then confirm expiration forces a new login.

## 6. Read-only agreement lookup

1. Search the exact agreement number, including leading zeros.
2. Confirm the DID comes from the portal href.
3. Confirm lookup does not open create, upload, declaration, or close.
4. Confirm UNIQUE credentials cannot read ELITE agreements.

## 7. Remaining evidence for portal mutations

Create, update, renew, close, cancel, and damaged-return remain blocked until supervised portal evidence exists for selectors, receipts, and company headers. Do not invent DOM selectors. Do not treat a Diamond status change as TARS success.

Read-only tests and real submissions stay separate. A read-only grant must never be reused for a mutation.

## 8. Grants, cleanup, and independent verification

1. Set `expiresAt` to the supervised window only.
2. After the last read, revoke the grant and disable `TARS_PORTAL_ENABLED` and Salik flags.
3. Independently confirm: grant `revokedAt` is set, no `uae-accept:` job remains queued, flags are off, and the worker is idle.
4. If cleanup cannot be verified, stop and escalate. Do not leave a grant to expire unattended.

## 9. Rollback and recovery

- Worker: restore the previous host path and confirm heartbeat of the previous version.
- Database: follow [phase16-migration-rollback-checklist.md](phase16-migration-rollback-checklist.md). Image-only rollback is unsafe after the fils conversion.
- Portal: if a mutation was never authorized, there is nothing to reverse on TARS. If an uncertain mutation is ever observed in a later authorized window, do not retry blindly.
