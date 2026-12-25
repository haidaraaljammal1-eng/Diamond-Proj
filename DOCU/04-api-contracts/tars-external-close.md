# TARS external close (staff-initiated)

Diamond financial closure is independent of the external TARS agreement. **Car-In** releases vehicle custody in Diamond only; it never submits a TARS portal close.

## Canonical operation

- **External close** = `RETURN_RENTAL` with Car-In odometer, fuel, time, and damage posture.
- **Staff action:** `POST /contracts/:id/tars/close` with body `{ "confirmed": true }` and header `Idempotency-Key`.
- Permission: `tars.operate` plus contract company access.
- Duplicate submits with the same `Idempotency-Key` replay the original close. Concurrent submits with different keys keep a single `RETURN_RENTAL` job.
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

Local pre-payment rental delete never authorizes cancellation of an official TARS agreement. When a DID or succeeded CREATE exists, Diamond records a **FAILED** `CANCEL_RENTAL` audit job (`TARS_CANCEL_REQUIRES_MANUAL`, `staffAuthorizedCancel: false`) that the worker cannot claim. Direct `execute(CANCEL_RENTAL)` is rejected (`TARS_CANCEL_ENQUEUE_ONLY`). The worker cancel flow refuses jobs that are not staff-authorized.

Live cancellation remains disabled: `cancelRentalSubmit` is still `PLACEHOLDER_PENDING_SCREENSHOTS`, `reviewedProfiles` is empty, and `portalConfirmationReady()` is false. Staff complete any required official cancel on the TARS portal, then use Diamond manual registration if the agreement must be linked.

## Phase 15 compatibility

Salik/parking auto-attribution to historical contracts must not infer TARS closure from Diamond `CLOSED` status. Use custody windows and authoritative ingest only.