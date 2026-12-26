# Violations & Salik (Road Liabilities)

Staff operational page (future UI: **Violations & Salik** / **المخالفات وسالك**). Backend domain name is **Road Liabilities**.

This is not a manual data-entry module. RTA violations, Salik tolls, Salik parking, and Salik violations enter only through provider/ingestion boundaries.

## Domain purpose

Track road events that may become customer financial obligations, while keeping GPS predictions out of confirmed debt, Reconciliation, and Finance.

## Observation vs liability

| Concept | Model | Meaning |
| --- | --- | --- |
| Observation | `RoadLiabilityObservation` | One normalized source event |
| Liability | `RoadLiability` | Canonical operational/financial obligation |

Do not collapse them. Customer identity stays on the attributed **Contract** — it is not duplicated on the liability.

## Prediction vs authoritative confirmation

A GPS gate crossing is an observation, not a charge.

| Source | `authoritative` | Confirmation | Collection |
| --- | --- | --- | --- |
| `GPS_INFERENCE` | always `false` | `PENDING_CONFIRMATION` | `NOT_READY` — never confirmed debt |
| `SALIK` / `RTA` | `true` | `CONFIRMED` | `OPEN` when matched + valid amount |
| `SALIK_MONITOR` | `true` | observation in 15C; liability only after 15D attach | `OPEN` when attached and matched; no automatic collection |

`sourceKey` is provenance, not financial authority. Authority is the explicit `authoritative` flag.

Do not automatically `REJECT` old predictions just because time passed.

## Sources

Known `sourceKey` values: `RTA`, `SALIK`, `GPS_INFERENCE`, `TARS` (portal fines ingest). Same RTA ticket via `TARS` then `RTA` ingest is blocked by `roadChargeReferenceRegistry`.

Today:

- RTA provider = **not configured** (`RtaUnconfiguredProvider`)
- Salik provider = **not configured** (`SalikUnconfiguredProvider`)
- TARS portal fines/Salik pull = **integration-tested on fake portal only**; UI sync chip shows last pull/error from `tarsFineSyncState` when portal fines enabled (placeholders selectors)
- No HTTP, no guessed `RTA_API_KEY` / `SALIK_BASE_URL` env vars
- Read APIs return 200 with `providers.rtaConfigured` / `salikConfigured` = false

This is not an application error.

## TARS unverified rule

Architecture allows a future TARS `sourceKey`. Do **not** assume TARS supplies traffic violations, tolls, amounts, timestamps, or vehicle events until official TARS API documentation proves it. No TARS traffic-liability adapter exists in this foundation.

## GPS crossing inference

After `GpsService.ingestLatestPosition` **accepts** a new point, an observer receives `{ previous, current }` **outside** the GPS transaction.

The detector uses the movement **segment** vs the gate **line/corridor**. Entering a radius around a gate is not enough. Heading is applied only when the gate has verified direction metadata — it is never invented.

A detected crossing creates:

- `sourceKey = GPS_INFERENCE`
- `eventType = SALIK_TOLL`
- no amount
- confidence `HIGH` / `MEDIUM` / `LOW`

Stale/duplicate GPS ingest does not run inference. Inference failure never rolls back GPS latest-state. Exact route coordinates are not stored on road liabilities and are not logged.

GPS jitter of the same physical crossing is deduplicated by vehicle + gate + ~2 minute proximity. This is **not** a Salik billing rule. Do not implement “two gates within one hour = one fee” from GPS.

## TollGate geometry

`TollGate` is a provider-neutral catalog (`networkKey` example: `SALIK`): line endpoints, corridor meters, optional heading, effective dates.

**Gate catalog is empty** in development and production until verified official geometry exists. Do not seed approximate Salik coordinates. Tests may insert fixtures only in `haidara_test`.

Production inference stays inactive until official geometry is loaded.

## Contract custody attribution

Attribution uses **actual vehicle possession**, not `currentRental`, not scheduled `startAt`/`endAt`, and not contract status alone:

`carOut.occurredAt <= event.occurredAt` and (`carIn` missing or `event.occurredAt < carIn.occurredAt`)

- 0 windows → `UNMATCHED`
- 1 window → `MATCHED` (`attributedContractId`)
- >1 → `AMBIGUOUS` (never auto-pick)

CLOSED historical contracts still match. Unmatched and ambiguous liabilities are kept; they are not discarded and are not chargeable.

Vehicle matching uses Diamond `vehicleId`, normalized plate, or `Vehicle.externalId`. No duplicate Vehicle rows.

## Chargeable rule

`isChargeableRoadLiability`:

- `confirmationStatus = CONFIRMED`
- `attributionStatus = MATCHED`
- `attributedContractId` present
- amount > 0
- `collectionStatus = OPEN`

GPS predictions never satisfy this. `confirmedOpenAmount` on the summary excludes them.

## Provider boundaries

```
External provider  →  adapter  →  NormalizedRoadObservation  →  ingestRoadObservation
GPS ingest (accepted)  →  observer  →  SalikCrossingDetector  →  GPS inference observation  →  ingest
```

Contracts and Vehicles must not call RTA/Salik/TARS APIs. `ingestRoadObservation` is internal — not a staff POST.

When official Salik arrives, exactly one strong GPS prediction (same vehicle, same gate when known, compatible type, close time) is upgraded on the **same** liability. Amount comes only from the official event. If GPS missed the crossing, the official event still creates a confirmed liability.

## Reconciliation integration boundary

Chargeable set: confirmed, matched to that contract, `OPEN`, valid amount (`listChargeableLiabilitiesForContract` / `COLLECTIBLE_WHERE`). GPS predictions never enter charge review.

`RoadLiabilityCustomerCharge.roadLiabilityId` is unique. One RoadLiability becomes one customer charge — either a Reconciliation line or a Post-Close Receivable, never both. Attachment does **not** mark collection `SETTLED`.

New manual `SALIK` / `VIOLATION` reconciliation lines are rejected (`ROAD_LIABILITY_REQUIRED`). Historical manual rows stay readable. Existing liability-backed reconciliation lines were backfilled into `RoadLiabilityCustomerCharge`.

Staff APIs:

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/road-liabilities/:id/customer-charge` | `violations.read` | Unified Charge Review read |
| POST | `/road-liabilities/:id/customer-charge/confirm` | `violations.charge` | Unified confirm; destination from Contract status |
| GET | `/contracts/:id/reconciliation/road-liabilities` | `contracts.reconcile` | REVIEW `available[]` + `attached[]` |
| POST | `/contracts/:id/reconciliation/road-liabilities/:roadLiabilityId/confirm-charge` | `contracts.reconcile` | REVIEW-only wrapper around the unified service |

Body: `{ customerChargeAmount, adjustmentReason?, adjustmentNote? }` only. Official amount, adjustment, currency, contract attribution, and destination are server-derived.

## Customer Charge Review

Official RTA/Salik amount on `RoadLiability.amount` is immutable. Staff may **increase** the customer charge before confirmation; they cannot decrease it in this workflow (discounts/waivers need a future explicit path).

- `officialAmount` = `RoadLiability.amount`
- `customerChargeAmount` ≥ official (default suggestion = official)
- `adjustmentAmount` = customer − official (server-derived)
- Increase requires `adjustmentReason`
- REVIEW destination: one `RoadLiabilityCustomerCharge` + one ReconciliationLine; totals recalculate
- CLOSED destination: one `RoadLiabilityCustomerCharge` + one `ContractPostCloseReceivable` (`OPEN`). Original reconciliation is unchanged. Contract stays CLOSED. Vehicle is unchanged.
- After confirmation the charge is locked; a different amount is `ROAD_LIABILITY_ALREADY_CHARGED`
- Future automatic fee suggestions may change `suggestedCustomerChargeAmount` only (`buildRoadLiabilityChargeProposal`)

Line mapping: `RTA_VIOLATION` / `SALIK_VIOLATION` → `VIOLATION`; `SALIK_TOLL` → `SALIK`; `SALIK_PARKING` → `SALIK_PARKING`. Parking never falls through to `VIOLATION`.

## Exact fils (Phase 15B)

Road-liability amounts, customer-charge snapshots, reconciliation lines/totals, post-close receivables, road/recon/post-close payments, unified invoices, finance ledger, and archive money columns are integer **fils** (1 AED = 100 fils). Rental `agreedAmount`, renewal `additionalAmount`, maintenance cost, and manual expenses stay whole AED and convert only at invoice, ledger, archive, and Stripe boundaries.

- Ingest accepts integer fils, including official `0`. Zero is history only: observation is stored, no financial liability, charge, reconciliation line, receivable, invoice, or financial notification.
- Exact Salik examples: `4.20` = 420 fils, `6.30` = 630 fils, `12.50` = 1250 fils. Aggregation `630 + 420 + 1250 = 2300` fils (`23.00` AED).
- Staff manual charges still accept whole AED `amountAed` and convert once to fils.
- Manual damage/fuel reconciliation lines still accept whole AED. The UI rejects fractional damage/fuel input instead of truncating it.
- Historical whole-AED rows convert once (`* 100`) in migration `20261225120000_road_liability_fils_parking`. Do not multiply a field already stored as fils.
- Rollback is safe only while every converted value remains divisible by 100. New enum values cannot be dropped while rows reference them.
- PostgreSQL `INTEGER` fils max is 2,147,483,647 (21,474,836.47 AED). Migration aborts if any historical amount would overflow.

GPS predictions never create ReconciliationLine or Post-Close Receivable.

## Finance integration boundary

Finance is not built here. Confirmed amount, currency, contract attribution, and collection status are on `RoadLiability`. `ContractPostCloseReceivable` is the foundation for later Finance consumption. V1 customer collection for open post-close receivables uses the shared Stripe Checkout engine (`POST /contracts/:id/post-close-receivables/:receivableId/payment`); official `RoadLiability.amount` stays immutable. GPS predictions must never appear as confirmed Finance exposure.

When a liability first becomes chargeable, one idempotent outbox event `road_liability.chargeable` is written (IDs and amount only — no PII, coordinates, or secrets).

## Operating company (UNIQUE / ELITE)

A road liability has **no company column**. Company is derived on read, by one
precedence that lives only in the Backend
(`resolveRoadLiabilityCompany` in `road-liability.mapper.ts`):

| Case | Company |
| ---- | ------- |
| `attributedContractId` is set | `attributedContract.company` — **always wins** |
| No Contract, `vehicleId` is set | `vehicle.company` |
| Neither | `null` — unmatched |

The Contract wins because it is frozen history: a Contract written under ELITE
keeps its liabilities ELITE for ever. The Vehicle is a safe fallback only because
`Vehicle.companyId` is write-once. An unmatched liability stays company-less —
Diamond never guesses, never falls back to UNIQUE, and there is no
`UNMATCHED` OperatingCompany row.

Salik follows the identical rule. Company is a Diamond business-domain property
and is never inferred from the Salik or RTA provider, the source account, the API
endpoint or an external reference.

- **DTO:** list and detail carry `company: { id, code, displayName, accentColor } | null`.
- **Filter:** `GET /road-liabilities?companyId=` is contract-first —
  `attributedContract.companyId = X` **OR** (`attributedContractId IS NULL` AND
  `vehicle.companyId = X`). A liability on a UNIQUE vehicle under an ELITE
  Contract answers to ELITE only. It composes with queue, channel, type, source,
  the three status dimensions, vehicle, contract, date range and search.
- **All Companies** (no `companyId`) includes unmatched liabilities. Omitting them
  would hide exactly the rows that need attention.
- **No duplicate columns.** `RoadLiabilityCustomerCharge` and
  `ContractPostCloseReceivable` deliberately have no `companyId`: both reach it
  through their Contract.

## Active & returned contracts — staff manual charge

Staff with `violations.charge` may create a **staff-attested** liability (`STAFF_MANUAL` provenance, not RTA/Salik provider confirmation) and collect via existing **DIRECT_COLLECTION** off-session when consent v2 is present. Eligibility is enforced server-side (list and charge share one predicate):

| Contract state | Eligible for list + manual charge |
| --- | --- |
| `ACTIVE`, no Car-In | Yes (no day limit while active) |
| `RETOUT` / `REVIEW` / `CLOSED` after Car-In | Yes until **30×24h** after `carIn.occurredAt` (UTC) |
| Before `ACTIVE` (`AWAITING` … `PAID`) | No |
| Car-In older than 30×24h | No (authorizations and history are retained) |

Listing a contract does not imply a saved card; off-session still requires Consent v2 on the same contract, an active saved method, and matching Stripe account/mode.

- `GET /road-liabilities/returned-contracts` (`violations.read`)
- `POST /road-liabilities/returned-contracts/:contractId/manual-charge` (`violations.charge`, `Idempotency-Key` required)
- Charge category is **TRAFFIC_VIOLATION** or **SALIK** only (no custom “other” type).
- Staff must enter a **violation/reference number** (trimmed; leading zeros preserved). Uniqueness is enforced per category (`TRAFFIC_VIOLATION` / `SALIK`) via `road_charge_reference_registry` (`RESERVED` → `CONFIRMED` on successful settlement, `RELEASED` on definitive failure).
- After successful settlement, the number is stored on `staffChargeDescription` and exposed as `staffEntered.referenceNumber` — never as an authoritative RTA/Salik provider reference. Provisional/failed staff attempts do not surface `staffEntered`.
- Delayed Stripe outcomes (webhook, provider poll, idempotent replay) align registry + `staffEntered` via `reconcileStaffManualChargeOutcome` on trusted confirmation or definitive failure only — no second invoice or Stripe charge. `PROCESSING` / `REQUIRES_ACTION` / `UNKNOWN` keep `RESERVED` until a trusted terminal result. Read-only discrepancy report: `APP/backend/scripts/diagnose-staff-manual-reference-inconsistencies.ts` (no auto-repair).
- **Local/dev database:** staff manual charge requires migration `20261017210000_road_charge_reference_registry` on the application database (e.g. `diamond` on port 5432). Without it, the API returns `REFERENCE_REGISTRY_SCHEMA_OUTDATED` (not a generic load error). Do not apply to production without ops approval; development uses `prisma migrate deploy` against the approved dev database only.
- **Database:** staff manual charge requires migration `20261017210000_road_charge_reference_registry` on the runtime app database. Without it, API returns `REFERENCE_REGISTRY_SCHEMA_OUTDATED` (HTTP 409). Apply on dev only with ops approval (`prisma migrate deploy` against the approved dev DSN — not production).
- Staff `Idempotency-Key` recovery (`staff-manual-idempotency-recovery.ts`): deduped replays classify provider phase (`PROVEN_PRE_PROVIDER` / `POSSIBLY_SENT` / `TERMINAL`). Orphan staff keys are cleared only when the idempotency row still has the original fingerprint (effect never marked `inflight:`), with no observation and no registry row for that key. Collection resumes only when pre-provider is proven and a stuck collect idempotency row exists; `POSSIBLY_SENT` never starts a new Stripe attempt. API may return `recoveryState` (`orphan_idempotency_cleared`, `collection_resumed`, `awaiting_provider`, `manual_review`).
- Confirmed **DIRECT_COLLECTION** payments enqueue `road_liability.customer_charge.confirmed` for invoice issuance (same outbox as reconciliation/post-close charges).

The main liabilities list and history are unchanged.

## No provider manual creation

Staff cannot create or patch rows that impersonate RTA/Salik/TARS provider ingestion. Official liabilities still enter only through provider/ingestion boundaries.

## API endpoints

Staff JWT. Permission: `violations.read`. No public or rental-token routes.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/road-liabilities/summary` | KPIs including unique `needsAttentionCount` (excludes predicted GPS amounts from `confirmedOpenAmount`) |
| GET | `/road-liabilities` | Paginated list, search, `queue`, `channel`, detailed filters, default `occurredAt DESC` |
| GET | `/road-liabilities/:id` | Detail + observation provenance timeline |
| GET | `/road-liabilities/:id/customer-charge` | Unified Charge Review read (`violations.read`) |
| POST | `/road-liabilities/:id/customer-charge/confirm` | Unified confirm (`violations.charge`); destination from Contract lifecycle |
| GET | `/road-liabilities/:id/collection` | Direct collection capability + frozen charge snapshot (`violations.read`) |
| POST | `/road-liabilities/:id/collection/off-session` | Stripe off-session when v2 consent on attributed Contract (`violations.charge`) |
| POST | `/road-liabilities/:id/collection/cash/confirm` | Cash receipt when attributed Contract is CASH (`violations.charge`) |
| POST | `/road-liabilities/:id/collection/payment-link` | Stripe Checkout fallback when off-session unavailable (`violations.charge`) |

## Direct collection (STRIPE-5 + CASH)

When a liability is confirmed, matched, and collectible, staff may settle it immediately through **`DIRECT_COLLECTION`** on `RoadLiabilityCustomerCharge` instead of waiting for Reconciliation or Post-Close Receivable.

| Channel | When | Settlement |
| --- | --- | --- |
| `STRIPE_OFF_SESSION` | Electronic rental + valid consent v2 on the **same attributed Contract** | Provider-confirmed `ContractPayment` (`CARD`) |
| `CHECKOUT` | Off-session unavailable; payment link created | Stripe Checkout webhook |
| `CASH` | Attributed Contract `collectionMode = CASH` (or confirmed CASH rental payment) | `POST …/collection/cash/confirm` → `ContractPayment` (`CASH`) |

Rules:

- Historical **attributed Contract** determines channel — never current renter or a saved card from another contract.
- Cash contracts: `cashCollectionRequired = true`, `offSessionAvailable = false`. Saved-card CTA hidden.
- Consent v1 remains historical and ineligible for off-session.
- Settlement is exactly once per liability (`roadLiabilityId` UNIQUE on customer charge).
- CLOSED contracts are not reopened; liability `collectionStatus` becomes `SETTLED`.

List search: vehicle name, plate, contract number, customer name, external reference, location. Filters: `companyId`, type, sourceKey, confirmation/attribution/collection status, vehicleId, contractId, date range.

## Statuses

- Confirmation: `PENDING_CONFIRMATION` / `CONFIRMED` / `REJECTED`
- Attribution: `UNRESOLVED` / `MATCHED` / `UNMATCHED` / `AMBIGUOUS`
- Collection: `NOT_READY` / `OPEN` / `SETTLED` / `DISPUTED` / `VOID`

No staff mutation routes for these statuses.

Read-only derived `workState` (not stored): SETTLED → VOID → REJECTED → DISPUTED → AWAITING_CONFIRMATION → AMBIGUOUS_MATCH → NEEDS_CONTRACT → ATTRIBUTION_PENDING → COLLECTIBLE (`isChargeableRoadLiability`, including CLOSED unmatched-to-reconciliation late charges) → NOT_READY.

List query extras: `queue=collectible|needs_attention|settled`, `channel=RTA|SALIK` (by type, so GPS-inferred Salik tolls are still Salik). Summary adds unique `needsAttentionCount`. Existing detailed filters remain.

## Idempotency

- Provider `externalEventId` → unique `(sourceKey, externalEventId)`
- Otherwise a conservative `ingestionFingerprint`
- Duplicate observation does not create a duplicate liability

## Frontend (staff UI)

Route: `/[locale]/violations` (`/ar/violations`, `/en/violations`). Module: `APP/frontend/src/modules/road-liabilities/`. Permission: `violations.read` (nav + page). Backend remains authoritative.

Page → `useRoadLiabilities` → Zustand store → `road-liabilities.api.ts` → central API client. Components do not call HTTP. No TanStack Query / SWR.

Visual hierarchy: five compact KPIs (outstanding Salik tolls, outstanding parking, outstanding violations, total outstanding customer amount, unresolved exceptions) → workspace tabs → toolbar (search, Company, authority, date, type, source, attribution, collection) → operational list or exception queue.

The main row shows official amount, customer amount, and one derived `workState`. Occurrence times render in Dubai time. GPS is detection provenance, not an authority. Amount `null` renders “Awaiting Official Amount”, never `AED 0`. Official zero remains observation history only and is excluded from staff lists, queues, and outstanding counts. Outstanding KPIs use customer charge amounts when present and stay scoped by company and active filters. `GET /road-liabilities/summary` accepts the same filters as the list, so a parking tab cannot keep unrelated toll totals. An empty filtered list keeps outstanding KPIs at zero.

Workspace tabs map to `kind=toll|parking|violation`, `queue=needs_attention|settled`, or the Salik exception queue. Pagination is server-side. Search covers vehicle, plate, contract, customer, and official reference.

Row click fetches `GET /road-liabilities/:id` once and opens Shared Drawer (vehicle, company, customer, contract, official reference, source, gate, Dubai occurrence and precision, official amount, customer adjustment, office wallet paid/due, destination, collection, adjustment history, provenance). Office wallet payment is distinct from customer collection. Matched contracts open existing `ContractDetailDrawer`. Vehicle GPS uses `/[locale]/gps?vehicleId=`. Search is explicit submit.

`GET /road-liabilities/exceptions` lists blocked, deferred, and review events. Retry (`POST /road-liabilities/exceptions/:id/retry`, `violations.charge`) only reattempts attachment. Human exceptions such as ambiguous custody or reference collision are not auto-assigned across companies.

Company renders through the shared `CompanyIdentity` under the vehicle plate in the
row and card, and beside the overview chips in the Drawer — identity, never a
lifecycle chip. An unmatched liability shows the neutral `OperatingCompanies.unmatched`
label instead of a marker; it is never drawn as a company. The Company filter
(All Companies / UNIQUE / ELITE) is built from the authoritative
`modules/operating-companies` store, sends `companyId` to the Backend, and never
reproduces the Contract-first precedence in the frontend. Simulated liabilities
carry no company, so the overlay shows the unmatched treatment rather than a
fabricated one.

Customer Charge Review happens in the Liability Drawer, not the table row and not a separate page. One Dialog covers both destinations; frontend does not choose the destination.

- Official amount is read-only. Staff never edit RTA/Salik data.
- Customer charge is editable only inside the Charge Review Dialog, defaulting to backend `suggestedCustomerChargeAmount`.
- First confirmation and a later increase are distinct dialogs. Both show official amount, current amount, new amount, incremental increase, and total additional fees.
- An increase requires a staff-entered reason. Equal amount does not. Optional note is allowed.
- Read: `GET /road-liabilities/:id/customer-charge` (`violations.read`). Confirm: `POST /road-liabilities/:id/customer-charge/confirm` (`violations.charge`) with `{ customerChargeAmount, adjustmentReason?, adjustmentNote? }` only.
- Backend derives destination: Contract REVIEW → Reconciliation line; Contract CLOSED → Post-Close Receivable (`OPEN`). Other Contract statuses are `NOT_ELIGIBLE`.
- One `RoadLiabilityCustomerCharge` per liability (`roadLiabilityId` UNIQUE) prevents the same liability becoming both a reconciliation charge and a post-close receivable.
- After confirm the Drawer shows the locked snapshot: Customer charge confirmed for `DIRECT_COLLECTION`, Added to Reconciliation for `RECONCILIATION`, or Post-Close Receivable Created for `POST_CLOSE_RECEIVABLE`. Before finalization, authorized staff may increase the customer amount with a reason. Official amount stays immutable and the customer amount cannot fall below official.
- The exceptions tab shows a loading state until the first exceptions response arrives. Human exceptions such as ambiguous custody stay staff-review only and do not offer retry.
- GPS predictions never show Charge Review and never create debt.
- CLOSED late-arrival stays COLLECTIBLE until charged. It does not reopen the Contract or rewrite the original reconciliation.
- The old `POST /contracts/:id/reconciliation/road-liabilities/:roadLiabilityId/confirm-charge` remains a REVIEW-only wrapper around the same service.

Contracts never wait for hypothetical future RTA/Salik. A GPS Salik crossing is a derived informational Contract flag (`roadLiabilitySignals`), not a Contract status and not a hold on Close.

The intentional Road Liabilities browser demo is scoped by `NEXT_PUBLIC_DEMO_SIMULATION_ENABLED` in development. It reuses the existing overlay store (`roadLiabilitiesOverlay`); simulated ids never hit `GET /road-liabilities/sim-…` or confirm APIs. Run/Reset/Disable affect local fixtures only. Production shows no demo control. The rental provider flag does not activate this overlay.
