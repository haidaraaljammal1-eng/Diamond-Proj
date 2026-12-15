# TARS real portal selector registry (RC6)

Evidence source: supervised AnyDesk discovery on the UAE office machine using the authorized **ELITE** company account. **UNIQUE** was not verified on this session.

All entries below are **candidates** until confirmed on the office machine under authenticated acceptance. Locators ship in `APP/backend/src/tars-worker/selectors/tars.selectors.ts`. Runtime metadata lives in `tars-real.registry.ts`.

## Trusted origins and paths

| Item | Value |
|------|--------|
| Portal origin | `https://tars.rta.ae` |
| Identity provider | `https://login.rta.ae` |
| Dashboard | `/apps/business/en/dashboard` |
| Contracts list | `/apps/business/en/rentals` |
| Create B2C | `/apps/business/en/rentals/new` |
| Contract details | `/apps/business/en/rentals/B2C:{opaqueDid}` |
| Update | `/apps/business/en/rentals/B2C:{opaqueDid}/editB2C` |
| Close | `/apps/business/en/rentals/B2C:{opaqueDid}/close` |

Treat portal DID values as opaque. Do not reconstruct them from a Diamond agreement number alone.

## Verified vs unresolved (acceptance)

| Status | Keys |
|--------|------|
| Configured candidates | Login, OTP delivery, dashboard heading, logout, contract search, NEW B2C link, vehicle multiselect, customer category labels, core `#field` IDs, declaration switch, Submit / Close Contract |
| Still placeholder (`PLACEHOLDER_PENDING_SCREENSHOTS`) | `createStep4Confirm`, `createPassportNumberPart2`, `createLicenseNumberPart2`, `closeSalikExpand`, `closeSalikTransactionId`, `cancelRentalSubmit`, several synthetic-only upload button keys |
| Unverified behavior | International driving license conditionals, PDF acceptance, Salik row expansion DOM, step 4 confirm modal |

## Selector recipe format

| Prefix | Example |
|--------|---------|
| (default) | `#passport` |
| `role:` | `role:button\|Login\|exact` |
| `placeholder:` | `placeholder:Enter your password` |
| `text:` | `text:/^Send OTP to mobile number/` |

Resolved by `portalLocator()` in the worker engine.

## Live execution

`reviewedProfiles` in `uae-policy.ts` remains empty. LIVE and LIVE_READ_ONLY grants are denied until authorized acceptance adds the profile hash `TARS_REAL_PORTAL_PROFILE_HASH` server-side.