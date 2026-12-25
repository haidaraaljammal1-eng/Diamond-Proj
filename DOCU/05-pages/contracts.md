# Contracts Page — Frontend V1

Staff Contracts desk for Diamond Rent Car. Backend contract: [contracts-backend.md](./contracts-backend.md). Visual source: `demo.html` `vContracts` (table + drawer). Fleet Set Rental Price is the create-offer entry. No mock contracts.

> **Operating company (UNIQUE / ELITE):** implemented. Rows, drawer, signed-document page and custody headers use historical `Contract.company`; the server-side filter sends `?companyId=`. The Official Contract prints the company identity supplied by its authoritative backend view/snapshot. Read [operating-companies.md](../00-system-overview/operating-companies.md).

## Route / Permission

- `/ar/contracts`
- `/en/contracts`

Navigation rail `contracts` → `/contracts`. Page access: `contracts.read`. Actions use `contracts.manage`, `contracts.activate`, `contracts.car_out`, `contracts.return`, `contracts.reconcile`, `contracts.close`, `contracts.renew`. Backend remains final authority.

## Architecture

```
ContractsPage
  → ContractsScreen
    → useContracts() / useContract()
      → contracts.store.ts
        → contracts.api.ts
          → Central API Client
            → Fastify Backend
```

UI dialog/drawer state stays in the screen. Transient issued-link URLs live in the Zustand store in memory only — never `localStorage` / `sessionStorage` / persisted Zustand. Raw tokens are converted to a customer URL then dropped.

## Module

`APP/frontend/src/modules/contracts/`

| Area | Files |
| ---- | ----- |
| API | `api/contracts.api.ts` |
| Store | `stores/contracts.store.ts` |
| Hooks | `hooks/use-contracts.ts`, `hooks/use-contract.ts` |
| Types | `types/contract.types.ts` |
| Screen / table | `components/contracts-screen/`, `components/contracts-table/` |
| Filters | `components/contract-filters/` + Shared `DataSearch` + Shared `DateRangePicker` |
| Drawer | Shared `Drawer` + `components/contract-detail/` |
| Timeline | `components/contract-timeline/` |
| Status | `components/contract-status/` |
| Link result | `components/contract-link-result/` |
| Forms | `forms/offer`, `payment`, `car-out`, `car-in`, `renew`, `reconcile`, `close` |
| Shared custody UI | `forms/custody/`: `custody-dialog.module.css`, `custody-ledger`, `custody-photos`, `custody-angles`, `custody-ledger.model`, `custody-draft` |
| Policy | `utils/contract-actions.ts`, `utils/contract-status.ts`, `utils/contract-timeline.ts` |
| TARS status | `api/tars.api.ts`, `stores/contract-tars.store.ts`, `hooks/use-contract-tars.ts`, `components/contract-tars/`, `utils/tars-status.ts` |

## List / search / filter

Server-side only. Changing any filter resets to page 1.

| Control | Query | Notes |
| ------- | ----- | ----- |
| Status chips | `status` | omitted when `all` |
| Search | `search` | Explicit submit via Shared `DataSearch` — no per-keystroke request |
| Date range | `from` / `to` | `YYYY-MM-DD` → ISO instants via Shared `DateRangePicker` (explicit Apply; one toolbar control) |
| Company | `companyId` | Historical `Contract.companyId`; active options from `GET /operating-companies` |
| Sort | `sort` | UX presets → Backend `field:direction` (`createdAt`, `agreedAmount`, `startAt`, `contractNumber`) |
| Pagination | `page` / `pageSize` | default 20 |
| Result count | — | `meta.total` |

No employee filter (Backend list does not support it).

### Date Range Filtering

- **UI:** Shared `DateRangePicker` (`src/shared/components/ui/date-range-picker`) built on **React DayPicker v9** with Diamond CSS — no native `<input type="date">` and no default DayPicker theme.
- **Architecture:** Controlled component (`value`, `onApply`, `onClear`). Contracts filters pass applied `from` / `to` strings from Zustand query state; the picker keeps a draft range inside its popover until Apply.
- **Server query:** `buildContractsQuery` still sends `from` / `to` as ISO instants (`YYYY-MM-DD` → `T00:00:00.000Z` / `T23:59:59.000Z`). Query param names are unchanged.
- **Explicit Apply:** Calendar clicks and quick presets update draft only. Apply sets `from` + `to`, resets `page` to 1, closes the popover, and triggers one list request. Clear removes the range and refetches.
- **Quick ranges:** Today, Last 7/30 Days, This/Last Month, Custom (i18n via `DateRangePicker` namespace).
- **Layout:** Two months side-by-side on desktop (`≥769px`); one month on mobile/tablet.
- **RTL/LTR:** `dir` from locale; logical CSS in picker + popover.
- **Date-only safety:** Calendar dates serialize with `formatCalendarDate` / `parseCalendarDate` (local calendar fields) — never blind `toISOString().slice(0, 10)`.
- **Active filter badge:** A date range counts as **one** active filter (not `from` + `to` separately).

## Status presentation

Canonical Backend statuses only: `AWAITING → FORM → SIGNED → PAID → ACTIVE → RETOUT → REVIEW → CLOSED`.

Shared `Chip`: AWAITING/FORM/RETOUT warn; SIGNED/PAID/REVIEW gold; ACTIVE ok; CLOSED neutral.

Labels: Awaiting Customer / Form Completed / Signed / Ready for Car-Out / Active / Return in Progress / Reconciliation / Closed.

## Action matrix

`getContractActions(contract, permissions)` AND Backend `actions` flags.

| Status | Staff actions |
| ------ | ------------- |
| AWAITING / FORM | Generate rental link (`contracts.manage`) |
| SIGNED | Confirm payment (+ optional regenerate link) |
| PAID | Car-Out |
| ACTIVE | Return link + Renew (both stay available after a return link is issued) |
| RETOUT | Receive vehicle / Staff Car-In (`contracts.return`). Waiting copy only if Car-In is not available. No Renew |
| REVIEW | Reconciliation; Close after Backend `canClose` |
| CLOSED | Read-only |

### Table action column

Each row shows at most two controls, in a fixed order and aligned to the inline-end edge:

1. **Next step** (the row's primary action): Shared `Button` `secondaryStrong` `sm` with an Iconify glyph naming the step. It is never gold-filled, so the page keeps one gold action. One width (`13.5em`) for every label, so the column reads straight.

   | Status | Glyph | Label |
   | ------ | ----- | ----- |
   | AWAITING / FORM | `mdi:link-variant` | Generate rental link |
   | PAID (`canCarOut`) | `mdi:car-key` | Car-Out |
   | ACTIVE | `mdi:car-clock` | Manage contract (opens the drawer with Renew and the return link) |
   | RETOUT (`canCarIn`) | `mdi:car-arrow-left` | Receive vehicle (opens the staged Car-In dialog) |
   | REVIEW | `mdi:scale-balance` | Reconciliation |

   The row action comes from one policy, `getContractRowAction` (`utils/contract-row-action.ts`), used by both the table and the screen handler. It reads only the Backend `status` and list `actions` (`canCarOut`, `canCarIn`); it never looks at whether a link exists. SIGNED, CLOSED, and a refused action show no next step, only View contract.

2. **View contract** (from SIGNED onward): 40×40 icon-only `secondary` button (`mdi:file-document-outline`) with `aria-label` "View contract {number}" and a `title` tooltip. Rows without it keep an empty 40px slot, so both controls line up across rows.

The column sizes to its content (`width: 1%`, `nowrap`), so no button is clipped. When the table itself is narrower than 880px (container query), the next step collapses to its 40×40 glyph; its label stays as the accessible name and tooltip, and cell padding tightens. Tab order inside a row: next step, then View contract. Both buttons stop propagation, so they never open the drawer.

Rows: the plate sits under the vehicle name in the cell direction, with only its text LTR-isolated (`<bdi>`). A contract without a linked Customer shows a muted "—" announced as "No linked customer"; in DEV OCR mode the hirer name exists only in the signed snapshot, which the list endpoint does not return.

The contract-number cell also shows a compact company identity marker. It uses
the backend accent but remains visually separate from the status chip.

## View contract (latest state)

The operational page shows the Contract company marker. Inside the printed A4,
the approved black header, logo, contact block, proportions, A4 dimensions and
legal body stay unchanged. Only the two legal company-name lines come from
`OfficialContractView.header.company`: UNIQUE prints يونيك / UNIQUE and ELITE
prints إيليت / ELITE. The current Vehicle company is never consulted.
For a legacy staff snapshot without this block, the frontend combines historical
`Contract.company` with the authoritative Operating Company lookup for rendering
only; the signed snapshot remains untouched.

From SIGNED onward (SIGNED, PAID, ACTIVE, RETOUT, REVIEW, CLOSED) every table row also shows **View contract**. It opens `/[locale]/contracts/[id]/contract`, the protected A4 page in read-only mode, showing the contract with everything recorded after signing:

- **Car-Out:** OUT mileage, fuel, the damage marks placed on the vehicle diagrams, and the hirer OUT signature image (streamed from the Car-Out signature endpoint).
- **Car-In:** IN mileage and fuel. The Car-In DTO carries no damage marks or IN signature yet, so those areas stay empty.

`liveContractView(detail)` (`modules/contracts/utils/live-contract-view.ts`) lays these records over a copy of `Contract.snapshot.officialContract`. The frozen snapshot is never mutated. Only completed events are applied: a Car-Out draft is not shown until the handover is completed. Frontend only, reusing `GET /contracts/:id`; there is no new Backend endpoint. When nothing has been recorded since signing, the page shows the signed copy under its signed title. `/[locale]/contracts/[id]/car-out/contract` still shows the signed copy only.

## Detail drawer

Row click opens the Shared Drawer. `GET /contracts/:id` shows number, status, vehicle, customer, pricing, period, payment, Car-Out/In, reconciliation, renewals, timeline, optional GPS Salik informational flag, and compact post-close receivables. Empty fields are omitted.

Timeline is derived from `contract.status` only (done / current / upcoming). REVIEW copy is financial review after return, not current possession.

## TARS integration status

Read-only. Full contract and rationale: [tars-integration.md](../04-api-contracts/tars-integration.md).

One drawer section, placed after the lifecycle timeline and before the staff action area — there is no TARS page. `GET /contracts/:id/tars` via `useContractTars()`, reusing the existing `contracts.read` request; no new permission and no role-name checks. The store is separate from `contracts.store`, is cached per contract, fetches once when the drawer opens or the id changes, and never polls.

Header shows an overall chip: **Not Connected / غير متصل حالياً** on the neutral champagne tone while TARS is unconfigured — a development state, never red — with the line "Synchronization will be enabled once the official TARS API is configured." When configured it shows **Connected**, plus `TARS Reference` (LTR-isolated) and `Last Sync` when the Backend has them.

Below it, the five approved procedures render as shared `IntegrationStatusRow` lines: Contract Registration, Contract Acceptance, Vehicle Handover, Vehicle Return, Contract Completion. Statuses map `NOT_STARTED` neutral / `PENDING` amber / `PROCESSING` gold with a slow pulse / `SUCCEEDED` positive / `FAILED` soft red.

Compact read-only indicators also sit in the Car-Out dialog (`TARS Handover`), the Car-In dialog and drawer Car-In record (`TARS Return`) and the Close dialog (`TARS Completion`). They render nothing while loading or on error.

**Portal mode (approved):** when `tars.operate` is granted, staff may **Retry** a CREATE_RENTAL job that is `WAITING_INPUT` (`Idempotency-Key`). **Renter OTP** stays on the integrations workspace. **Evidence** opens masked capture for failed/dry-run jobs when `tars.manage` is granted. There are still no Register/Send/Submit/Test/Sync-Now shortcuts — the worker executes from contract state. SSE (`GET …/tars/stream`) plus 5s polling refresh the drawer. Public rental `tarsOtp` remains informational for portal-assisted OTP; lifecycle actions stay staff-side. While loading, skeletons; read errors show only inside the TARS section.

Staff with `tars.operate` close an open external agreement from this section. **Close TARS agreement** opens the shared Dialog; Cancel and **Close on TARS** use compact `md` buttons on one row. Confirm posts `POST /contracts/:id/tars/close`. Staff without operate permission see status only.

## Fleet Set Rental Price

AVAILABLE vehicle with no `currentRental` → real dialog.

`POST /contracts/offers` then `POST /contracts/:id/rental-link`. Default fleet rates are suggestions only. `agreedAmount` is what is sent. Periods: DAILY / WEEKLY / MONTHLY / CUSTOM.

After success the link result UI offers Copy / Open. Vehicle stays AVAILABLE until PAID.

## Rental / return / renewal links

Staff generate real Backend tokens. Frontend builds `/{locale}/rental|return|renew/{token}`. Rental public pages are live (`PublicRental` module). Return public pages are live (`PublicReturn` module at `/[locale]/return/[token]`). Renewal public pages are live (`PublicRenewal` module at `/[locale]/renew/[token]`). Open Link is Development / QA preview, not an operational staff action. Copy still copies the real URL.

## Payment confirmation

SIGNED → customer Stripe Checkout on the public rental page (`POST /contracts/rental/:token/payment`). Staff manual `POST /contracts/:id/payment/confirm` is disabled in V1. Trusted provider confirmation moves SIGNED → PAID; fleet card becomes Ready for Car-Out.

## Car-Out

The contract-scoped Car-Out dialog opens from a PAID Contract. Its contextual
header shows historical `Contract.company`; the custody workflow is unchanged.
Its wide Shared Dialog fills most of the viewport, with one content scrollbar
and a fixed action footer. It shows a short preview of the frozen signed A4
contract from `Contract.snapshot.officialContract`, confirmed payment, and
contract/vehicle identity. **Open full-size A4 contract** opens
`/[locale]/contracts/[id]/car-out/contract` in a protected page, rendered at its
original A4 size. The legal copy stays read-only; Vehicle OUT edits remain in the
same Car-Out draft. Staff signature images are read through `contracts.read`.

Header: vehicle name first, then a plate block (plate code merged into the number, LTR) with color and year, then contract number and hirer. One status line holds shared `Chip`s for contract status, confirmed payment (omitted until confirmed) and vehicle status, followed by the TARS handover row. While PAID and not handed over, vehicle status reads Reserved alone; the fleet status is not appended.

Step 1 edits only Vehicle OUT mileage, fuel, damage, notes and the separate hirer handover signature. Save Draft persists through the existing PATCH/signature routes without changing PAID or the Vehicle's AVAILABLE + reserved state. Next saves Step 1 before opening Step 2; save/validation errors appear next to the fixed actions. Reopening reloads the latest draft, signature and photos.

Step 2 is vehicle photography. Required slots: FRONT, REAR, LEFT, RIGHT. OTHER is optional and visibly marked optional. Each slot supports camera capture, file upload/replace and delete; progress comes from the Backend projection. Complete Handover is available only after saved mileage, fuel, OUT signature and all four required photos. `POST /contracts/:id/car-out/complete` alone changes PAID → ACTIVE and Vehicle AVAILABLE → RENTED atomically, then refetches Contracts and Vehicles. The signed legal snapshot and A4 design do not change.

## Return link / public return

**Generating a Return Link does not change Contract lifecycle status.**

| Event | Contract | Vehicle | Renew | Receive vehicle |
| ----- | -------- | ------- | ----- | --------------- |
| `POST /contracts/:id/return-link` (issue, copy, open, regenerate) | ACTIVE | RENTED | available | not available |
| Hirer confirms on the link: `POST /contracts/return/:token/confirm` | RETOUT | RENTED | not available | available |
| Car-In completed (future Car-In UX) | REVIEW | decided by Car-In | not available | done |

The confirm button sits on the public return page and is shown only while the contract is ACTIVE. Staff who receive the car at the desk open the same link and confirm there; there is no separate staff transition. The page tells the hirer that confirming ends the chance to extend and to contact the office to extend instead. Renewal is serialised with return confirmation on the `contract_lifecycle` advisory lock, and confirming revokes unused renewal links. RETOUT fleet action opens contract detail (does not mint a new link). Customer page `/[locale]/return/[token]` is public, token-scoped, no staff JWT, no AppShell. It shows office, contract number, vehicle, agreed return context, and instructions. It never exposes TARS, reconciliation, payment internals, or a close action. Customer cannot submit Car-In.

## Car-In

Staff operational action on RETOUT, opened by **Receive vehicle / استلام السيارة**
when the Backend says `actions.canCarIn`. Its contextual header shows historical
`Contract.company`; no return fields, evidence rules or lifecycle behavior changed.
It is the return side of the same custody workflow as Car-Out and uses the same
wide Shared Dialog, header, ledger, two steps, photo grid and footer. PAID, ACTIVE,
REVIEW and CLOSED never offer it.

**Staged endpoints** (`contracts.return`, read through `contracts.read`), one per action, each returning the authoritative Car-In work state:

| Action | Call |
| ------ | ---- |
| Read work state | `GET /contracts/:id/car-in` |
| Save draft | `PATCH /contracts/:id/car-in` (`mileageIn`, `fuelIn`, `damageIn`, `notes`) |
| IN signature | `POST /contracts/:id/car-in/signature`, streamed back from `/car-in/signature/stream` |
| Photo slot | `POST /contracts/:id/car-in/photos?angle=…`, `DELETE /car-in/photos/:photoId`, stream `/car-in/photos/:photoId/stream` |
| Complete | `POST /contracts/:id/car-in/complete` (`Idempotency-Key`) |

The legacy single-shot staff Car-Out and public Car-In routes are removed from the API; the frontend uses staged draft + complete only. Public return stays on `GET /return/:token` and `POST /return/:token/confirm`.

**Step 1 — Return details (بيانات استلام السيارة).** `VehicleConditionSheet side="IN"` (damage map, damage tools, fuel selector, hirer signature pad) beside the field panel (`mileageIn`, notes, saved-signature preview). IN values are independent: nothing is prefilled from Car-Out. Required to continue: mileage, fuel and an IN signature (drawn now or saved earlier); damage and notes are optional. **Save Draft** persists mileage/fuel/damage/notes and uploads a newly drawn signature; the Contract stays RETOUT and the Vehicle stays RENTED. Reopening the dialog restores mileage, fuel, damage, notes, signature and photos from the server.

**Step 2 — Vehicle photos (تصوير السيارة).** Same five slots as Car-Out: FRONT, REAR, LEFT, RIGHT required; OTHER optional (`forms/custody/custody-angles.ts`). Camera capture, upload, replace and delete per slot; progress comes from the DTO `photoEvidence`, never from a hardcoded count.

**Next** (التالي إلى تصوير السيارة) validates, saves the draft and uploads the signature before moving on; a failure keeps Step 1 open with the error in the footer region. **Back** (رجوع إلى بيانات الاستلام) keeps all state, with no refetch.

**Complete** (تأكيد استلام السيارة) is enabled only when the DTO says `actions.canComplete`; the frontend does not recompute completion rules. It opens the nested Shared confirmation Dialog and then calls `/car-in/complete`. The response is authoritative: RETOUT → REVIEW, Vehicle RENTED → AVAILABLE, and the store refreshes contract, list and fleet, so the new state appears without a manual browser refresh. Car-In never closes the contract, and no OUT/IN comparison exists yet.

**Ledger.** The return ledger (`forms/custody/custody-ledger.tsx`, shared with Car-Out) lists Mileage IN, Fuel IN, Damage IN (optional) and IN signature, then the four required photo slots plus optional OTHER, with the same rhombus states: saved, missing, not saved (a local edit), optional. `custody-ledger.model.ts` holds the pure state/progress rules and `custody-draft.ts` the Step 1 validation and PATCH body; both are unit-tested.

Drawer Car-In copy: Vehicle returned / حالة الحيازة: انتهت. GPS Salik is a small informational champagne flag (`hasSalikGpsSignal`), never “waiting for a violation”. Compact Post-Close Charges appear when receivables exist.

## Reconciliation / Close

Diamond V1 does not use rental deposits. Reconciliation `finalAmount` equals `chargesTotal`. No deposit collection, deduction, credit, or refund exists.

REVIEW → line items (`DAMAGE` / `FUEL` / `LATE` / `SALIK` / `VIOLATION` / `OTHER`). The dialog lists every category and opens with empty Salik and Violation rows (amount / reference / note) so those settlement types are visible immediately — no live engines and no invented amounts. Totals come from the Backend after save (`chargesTotal`, `finalAmount`). Close uses Shared confirmation Dialog and is available only when Backend `canClose` is true (REVIEW + Car-In + approved reconciliation). REVIEW → CLOSED. Close does not release the vehicle; Fleet trusts refreshed backend state (a newer rental may already be RENTED).

## Overlay stacking

Shared Dialog stacks above Shared Drawer (dialog z-index 110, drawer 95/96). Escape on the dialog does not close the drawer. See `AGENTS.md`.

## Renewal

ACTIVE contracts only. The same Contract stays ACTIVE; no second Contract or Rental is created. Vehicle stays RENTED. Staff enter `additionalDays` + `additionalAmount` when generating a Renewal Link (`POST /contracts/:id/renewal-link`). Those values are stored as a pending `ContractRenewal` and become the server-owned offer. The customer page `/[locale]/renew/[token]` is public, token-scoped, no staff JWT, no AppShell. The customer reviews Current Rental vs Renewal Offer and confirms; when `additionalAmount > 0`, Stripe Checkout must confirm before terms apply. Zero additional amount may apply without payment. The client cannot override amount, duration, vehicle, or contract identity. Used links may be reloaded for the success state. Drawer Renewal History uses existing `ContractRenewal` rows (date, previous/new end, days, amount, pending vs confirmed). Staff with renew permission see **Cancel renewal** / **إلغاء التجديد** only for electronic rows in `PENDING` or `AWAITING_PAYMENT` (confirmation dialog → `POST /contracts/:id/renewals/:renewalId/cancel`); office unpaid, paid, and no-charge rows hide the action. Staff-deferred traffic/Salik charges registered for reconciliation appear in **Deferred reconciliation charges** on contract detail (`deferredReconciliationCharges`: reference, amount, type, note that collection happens in final reconciliation). Renewal is not part of mandatory TARS execution. Hidden in RETOUT / REVIEW / CLOSED.

## Refresh

Sensitive mutations refetch the contract, contracts list, and vehicles list.

**External changes.** Contracts also change outside this page: a customer confirming or paying through a Rental Link, or another staff session. While the Contracts page is mounted, `useContracts()` re-reads `GET /contracts` through the store's `refresh({ quiet: true })`:

- when the window regains focus;
- when the tab becomes visible again (`visibilitychange`);
- every 30 s while the tab is visible (`CONTRACTS_REVALIDATE_INTERVAL_MS` in `utils/contracts-revalidation.ts`). Polling stops while the tab is hidden and resumes when it is visible.

A hidden tab never refreshes. Focus and visibility events within 2 s collapse into one request, and a new one never starts while one is in flight. The quiet refresh keeps the rows on screen (no loading state, no skeleton); filters, page, sort and the open drawer are untouched; a failed background read keeps the current rows. Status chip and row action re-derive from the same refreshed `ContractListItemDto` (`getContractRowAction`), so SIGNED → PAID shows "Ready for Car-Out" and Car-Out together.

List requests go through a latest-wins gate (`utils/list-request-gate.ts`): a request for the same query joins the one in flight, and a request for a new query (filter, page, sort) marks the older one stale so it cannot overwrite newer rows. This complements the refetch after local staff mutations.

## Errors / idempotency

Store keeps `ApiRequestError` including `context.reason`. UI maps `CONTRACT_*` codes via next-intl. Payment, Car-Out, Car-In, renew, close send `Idempotency-Key` per UI attempt.

## Out of scope

White Contract PDF, Stripe / Tamara / Tabby, Salik / Violations engines, Finance, Invoices, GPS map, WhatsApp, Maintenance workflow, TARS renewal execution.
