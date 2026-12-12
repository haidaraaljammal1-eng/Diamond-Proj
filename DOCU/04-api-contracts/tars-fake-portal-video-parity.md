# Fake TARS portal — parity with the real portal (Dec 2026 client recording)

The fake portal under `APP/backend/tests/fixtures/fake-tars-portal/` was restructured so its
create wizard matches the real TARS portal as observed in the client's Dec 2026 screen
recording. This note maps each fake-portal screen to its real-portal source and lists what
remains UNVERIFIED.

Timestamp note: the analysis handoff identified each observation by wizard step, not by
exact mm:ss. Exact timestamps should be filled in from the recording when it is next
reviewed; the step references below are the locator.

## Screen map

| Fake-portal screen | Real-portal source (recording) | Notes |
|---|---|---|
| `pages/login.html` — username/password | Recording start (login) | Unchanged; credentials flow unverified against the live portal. |
| `pages/otp.html` — OTP code | Login OTP segment | Expected code `123456` is a fake-portal fixture. |
| `pages/contract-form.html` step 1 — "Enter vehicle details" | Create wizard, step 1 | Plate number, plate code, odometer out. |
| `pages/contract-form.html` step 2 — "Enter customer details" | Create wizard, step 2 | Existing-customer searchable select (search by EID / mobile) with "Or" separator; customer-type cards TOURIST / RESIDENT / GCC National; passport and driving licence numbers each split into TWO adjacent inputs; International Driving License (+ Issued By); Visit Expiry; Contact section: Address, City, Postal Code (optional), Emirate (select), Country (searchable dropdown, full country names), Phone (flag + fixed +971 prefix + number), Email (optional); "Passport Issued By" label. |
| `pages/contract-form.html` step 3 — "Enter contract details" | Create wizard, step 3 | Agreement Number; Agreement Start Date + Start Time (custom time picker, typed text accepted); Expected Return Date/Time; Select Employee dropdown; Fuel / Battery Charge Level slider 1/8..8/8; signed-contract upload. |
| `pages/contract-form.html` step 4 — "Additional details" (drivers) | Create wizard, step 4 | DRIVERS table (NAME / LICENSE / NATIONALITY); the customer is auto-added as the default driver row; ADD NEW DRIVER button. |
| `pages/contract-form.html` step 5 — "Summary" | Create wizard, step 5 | Full-page summary; attachment counters Customer (n) / Driver (n) / Rental (n) — the recording showed Customer (2) / Driver (2) / Rental (1), the fake counts actual uploads; declaration toggle ("I hereby declare that I have provided the accurate information..."); Submit. |
| Upload widgets (steps 2, 3, 4) | Upload interactions throughout | Dashed drop zone with "Drag and drop your files anywhere to upload"; Upload File button with spinner during upload; uploaded files render as chips with GUID-renamed filenames plus a delete icon. |
| `pages/fines.html`, `pages/salik-trips.html` | Earlier fixtures | Not covered by the recording; unchanged. |

## UNVERIFIED items

- **Step 4 -> 5 modal.** A dark, unreadable modal appears between steps 4 and 5 on the real
  portal. Its text and purpose could not be read from the recording. The fake portal models
  it as a confirm dialog (`createStep4ConfirmModal` / `createStep4Confirm`) and marks it
  UNVERIFIED in code comments.
- **Upload file-size limit.** It is unclear from the recording whether the portal enforces
  a 5 MB or 10 MB per-file limit. The fake portal enforces no limit.
- **"Visit Expiry" vs "Visa Expiry".** The step-2 label spelling could not be confirmed;
  the fake portal uses "Visit Expiry".
- **Step-3 label that may be "Rental Location".** One step-3 label was only partially
  legible and may read "Rental Location". No such field is modelled yet.
- **Passport / licence split semantics.** The two adjacent inputs for passport and driving
  licence numbers are observed, but what goes in each half is unknown; the worker fills the
  first input with the full number.
- **Real selectors.** `src/tars-worker/selectors/tars.selectors.ts` remains
  `PLACEHOLDER_PENDING_SCREENSHOTS`; only the fake portal's data-testids are known.
