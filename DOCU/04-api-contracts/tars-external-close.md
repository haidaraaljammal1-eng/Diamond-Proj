# TARS external close (staff-initiated)

Diamond financial closure is independent of the external TARS agreement. **Car-In** releases vehicle custody in Diamond only; it never submits a TARS portal close.

## Canonical operation

- **External close** = `RETURN_RENTAL` with Car-In odometer, fuel, time, and damage posture.
- **Staff action:** `POST /contracts/:id/tars/close` with body `{ "confirmed": true }` and header `Idempotency-Key`.
- Permission: `tars.operate` plus contract company access.
- Audit: `contract.tars_close_requested`.

## SETTLE_RENTAL

`SETTLE_RENTAL` does **not** perform a second portal close. Integration `execute` rejects new `SETTLE_RENTAL` with `TARS_SETTLE_EXTERNAL_CLOSE_DISABLED`. The lifecycle scheduler does not enqueue RETURN or SETTLE.

## Worker

Real portal close UI is driven from `return-rental.flow.ts` (RC6 close-contract selectors). `settle-rental.flow.ts` is a no-op mapping stub returning `PORTAL_CLOSE_MAPPED_TO_RETURN`.

Live mutations remain policy-blocked (`reviewedProfiles` empty, `portalConfirmationReady()` false).

## Vehicle custody warning

`GET /vehicles/:id/tars-open-agreement?excludeContractId=` (`vehicles.read`) returns a non-blocking warning when another contract on the same company vehicle still has an external agreement open (`RETURN_RENTAL` not succeeded) and a verified DID exists (CREATE succeeded or staff manual reference + DID). Contract link visibility requires `contracts.read`.

## Manual registration close

Staff close eligibility treats a verified external DID plus `manualTarsReference` as registration-confirmed when automated `CREATE_RENTAL` did not succeed. Diamond never fabricates a DID.

## CANCEL_RENTAL

Pre-payment rental delete enqueues `CANCEL_RENTAL` with `TarsOperation` tracking (`PENDING_PROVIDER`). Direct `execute(CANCEL_RENTAL)` is rejected (`TARS_CANCEL_ENQUEUE_ONLY`). Live portal cancel remains policy-blocked; synthetic worker flow only.

## Phase 15 compatibility

Salik/parking auto-attribution to historical contracts must not infer TARS closure from Diamond `CLOSED` status. Use custody windows and authoritative ingest only.