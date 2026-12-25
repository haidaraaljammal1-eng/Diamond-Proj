# TARS Integration Foundation (Official)

## UAE portal pre-discovery • RC5

Portal creation starts after completed Car-Out. The company login challenge belongs to authorized staff only. The renter never receives a TARS challenge in this workflow. The separate official API history and manual registration rules below remain intact. [Field map](../00-system-overview/uae-worker-rc5-mapping.md) and [offline evidence](../00-system-overview/uae-worker-rc5-evidence.md) describe scope, corrections and limits. No live permission is enabled.

Backend foundation aligned with **official RTA/TARS documentation**. Diamond does **not** call live TARS APIs in production today: credentials and some staging semantics remain unverified. No endpoint, field name or success assumption is invented beyond what the official docs establish.

Module: `APP/backend/src/modules/integrations/tars/`. Prisma: `APP/backend/prisma/schema/tars.prisma`.

Browser portal automation (worker, jobs, staff Retry/OTP) is documented in
[tars-portal-foundation.md](./tars-portal-foundation.md). Live portal selectors and RTA HTTP API remain unverified; production uses `TarsUnconfiguredProvider` / `portal` provider per company config.

## 1. Diamond remains Source of Truth

`Contract`, `Customer`, `Vehicle`, payments, Car-Out/Car-In, reconciliation and attachments stay authoritative. TARS tables store only:

- external identifiers (`externalRentalDid`, legacy `externalContractId`, Vehicle DID)
- async `providerRequestId`
- operation attempt history
- OTP challenge metadata (never the OTP value)
- safe provider error codes and timestamps

Never stored: raw TARS request/response bodies, credentials, OTP plaintext, attachment bytes.

## 2. Operating companies — separate integrations

| Routing source | Provider selection |
| -------------- | ------------------ |
| `Contract.companyId` | Contract rental lifecycle + OTP |
| `Vehicle.companyId` | Vehicle DID sync |

UNIQUE and ELITE are **independent** TARS integrations. No fallback, no default company, no crossover. `createTarsProvider(companyCode)` is the only selection point.

Per-company configuration namespaces: `TARS_UNIQUE_*` and `TARS_ELITE_*` (base URL, auth, agency DID, client credentials shell, timeouts). See [tars-api-scope-matrix.md](./tars-api-scope-matrix.md).

Central orchestration: `TarsWorkflowOrchestrator` (`tars-workflow.orchestrator.ts`) — domain code must not scatter TARS calls.

## 3. Official capabilities (current writes)

| Capability | `TarsOperationType` | Notes |
| ---------- | ------------------- | ----- |
| Create rental | `CREATE_RENTAL` | Async — HTTP 202 is **not** success |
| Update rental | `UPDATE_RENTAL` | Repeatable per `correlationSubject` (renewal id, revision, …) |
| Return rental | `RETURN_RENTAL` | Async |
| Settle rental | `SETTLE_RENTAL` | Async |

Legacy enum values (`REGISTER_CONTRACT`, `CONTRACT_ACCEPTANCE`, `HANDOVER`, `RETURN_DOCUMENTATION`, `COMPLETE_CONTRACT`) remain in the database for migration-safe history. New writes use official types only.

## 4. Async operation model

Statuses for new rows:

| Status | Meaning |
| ------ | ------- |
| `SUBMITTING` | Diamond claimed the attempt; provider call in flight |
| `PENDING_PROVIDER` | TARS accepted the request (e.g. HTTP 202) — `providerRequestId` stored |
| `SUCCEEDED` | Authoritative success from TARS status poll / immediate confirmed response |
| `FAILED` | Terminal failure |

Legacy `PENDING` / `PROCESSING` rows map to `SUBMITTING` in staff projections.

Pattern: **claim → provider call outside transaction → persist outcome**. `refreshPendingOperation()` polls `getAsyncRequestStatus(providerRequestId)` when a real provider exists.

## 5. Vehicle TARS DID

`TarsVehicleIntegration` — scoped by `(vehicleId, companyId)`:

- `externalVehicleDid`
- `syncStatus` (`NOT_STARTED` … `SYNCED` / `FAILED`)
- `lastSuccessfulSyncAt`, `lastErrorCode`

Future logic: reuse DID when present; otherwise lookup → store → create only when officially required. Not wired to Finance or Maintenance.

## 6. Attachments

`TarsAttachmentUpload` maps Diamond `Attachment` → TARS upload result per company (`externalUrl`, `externalHash`). No staff-authenticated Diamond stream URL assumption. Upload network calls are **not** implemented until multipart contract is confirmed in staging.

## 7. OTP / digital contract approval foundation

Separate from Diamond-generated OTP.

Provider boundary:

- `requestContractOtp(...)`
- `verifyContractOtp(...)`

`TarsContractOtpChallenge` stores challenge reference, masked destination, expiry, verification status, attempt count — **never** the OTP code.

### Public rental API (token-scoped)

| Route | Purpose |
| ----- | ------- |
| `POST /contracts/rental/:token/tars-otp/request` | Request OTP (rate-limited) |
| `POST /contracts/rental/:token/tars-otp/verify` | Verify OTP (rate-limited) |

Rules: token-only auth; contract/company/mobile derived server-side; fail closed when provider unconfigured; generic safe errors; signing blocked server-side when OTP required and not `VERIFIED`.

Public rental context includes `tarsOtp` state for UX. Frontend **Verify identity** step is decoupled from CREATE_RENTAL timing.

Diamond OTP UI statuses (not official TARS names): `NOT_REQUIRED`, `NOT_STARTED`, `CODE_SENT`, `VERIFIED`, `FAILED`, `EXPIRED`, `RATE_LIMITED`, `UNAVAILABLE`. Frontend adds local `REQUESTING` / `VERIFYING` during API calls. Provider may supply `otpLength`, `expiresAt`, `resendAvailableAt`, `attemptsRemaining`.

## 8. CREATE_RENTAL timing — unresolved

**Decision gate:** `TARS_CREATE_RENTAL_CHECKPOINT_PENDING_STAGING_VERIFICATION`

> Does TARS require an existing Rental DID before contract OTP / digital approval?

Architecture supports both answers (OTP before or after CREATE_RENTAL). **Implemented:** one `CREATE_RENTAL` portal job after Car-Out when portal automation is active. Renter OTP stays decoupled in portal provider mode.

## 8b. External close (staff only)

See [tars-external-close.md](./tars-external-close.md). RETURN_RENTAL is never scheduled automatically.

## 9. Road liabilities

Official TARS docs confirm charges, Salik and fines capabilities. Portal worker flows ingest fines/Salik into Road Liabilities when enabled (`PULL_FINES` / `PULL_SALIK`). Salik **monitor** reads are separate (`salik-read.md`). Contract TARS lifecycle does not create road liability rows.

## 10. Staff API

`GET /contracts/:id/tars` — projection with `closeAction`, `externalAgreementStatus`, and Diamond vs TARS status fields. `POST /contracts/:id/tars/close` — staff external close (idempotent). `POST …/operations/CREATE_RENTAL/retry` — resume missing-input create only.

## 11. Contract lifecycle

TARS state does **not** extend `Contract.status`. Existing Public Rental, FORM, signatures, Stripe, PAID, Car-Out/Car-In, Renewal, Reconciliation, Close and Finance behaviour is unchanged.

## 12. Tests

Unit: `tests/unit/tars-official-foundation.test.ts`, `tests/unit/tars-integration.test.ts`. Integration (disposable DB): `tests/integration/tars-integration.test.ts` with `RUN_INTEGRATION=true`.

## 13. Staging questions (open)

1. Rental DID required before OTP?
2. Exact async status poll endpoint and terminal payloads
3. Vehicle lookup/create API shapes and mandatory fields
4. TARS Upload multipart contract (fields, hash algorithm)
5. Per-company credential storage (`agencyDid`, client id/secret, rental counter)
6. OTP delivery channel semantics and authoritative expiry

## 14. Staff-assisted manual registration (automation off)

After completed Car-Out, the contract drawer can show **Awaiting registration**, the existing staff contract PDF, and labels for missing Diamond fields. The list is a preparation aid based on Diamond's existing rental data checks, not a guarantee of the external portal's requirements. Staff use their authorized TARS process separately. Only after TARS confirms the contract may staff confirm and save its reference in Diamond. The saved state is staff-attested, not checked by Diamond against TARS. Missing fields are advisory because staff may have supplied them separately in TARS.

- `GET /contracts/:id/manual-registration`: contract viewers in scope receive status, missing field keys, and any saved reference and recording time. No duplicate customer document or identity data is exposed by this endpoint. Existing contract details and PDF access are unchanged.
- `PUT /contracts/:id/manual-registration`: requires contract view and Car-Out permissions (legacy or equivalent functional permissions), plus `confirmed: true` and an opaque 1–80 character reference. The contract's immutable operating company controls reference uniqueness. This release scopes manual registration to the assigned employee (creator when unassigned) and system admins; operating-company memberships are not an RBAC feature of this branch. An existing reference cannot be changed here. Repeating the same save is safe and does not create a second audit event.
- Manual entry is unavailable before completed Car-Out, if portal automation is globally enabled, or if the contract already has an integration reference or any registration/create attempt. Do not bypass this safeguard. An existing manual record remains readable, and the existing automated create claim is blocked for that contract if automation is enabled later. No manual action creates a portal job, a provider success, an external Rental DID, or a contract lifecycle change.
- Existing development bootstrap applies the additive migration and regenerates Prisma; no new seed data or permission keys are needed. For a fresh install, the branch's older migration chain must be verified separately before use on any existing database.

## Windows pre-live worker

See [UAE worker policy, device health and build](../00-system-overview/uae-worker.md). The restricted Windows release has no live mutation permission.

RC2 ships the full flow registry for isolated synthetic testing. The device-health response includes the authorized company and poll grant. Workers bind job-scoped requests with x-diamond-job where the job ID is absent from the request body. Staff-facing TARS and official API timing remain unchanged.

The device-health version allowlist accepts RC1 through 1.0.0-rc.4. The [RC4 configuration correction](../00-system-overview/uae-worker-rc4-evidence.md) preserves device identity as a UUID string. See [Windows registration checks](../00-system-overview/uae-worker-rc3-evidence.md).

## Staff workspace

The staff page `/[locale]/integrations/tars` is documented in [Salik and TARS integrations workspace](../05-pages/integrations-tars.md). It displays existing session, OTP, and Salik snapshot APIs only. It does not add execute/retry/sync controls or customer-facing TARS state.
