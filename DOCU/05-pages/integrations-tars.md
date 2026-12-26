# Salik and TARS integrations workspace

Route: `/[locale]/integrations/tars`

Permissions: `tars.operate` or `tars.manage` (navigation + APIs). Account settings require `tars.manage`. TARS **Log in now** requires `tars.operate`.

## Purpose

Staff workspace for cached Salik reads and TARS portal sessions. The page keeps the existing route and does not add live portal refresh controls.

## Layout

1. Shared page header — **Salik and TARS** / **تكامل سالك وتارس**
2. OTP and session alerts remain reachable on every tab. The AppShell banner still owns the first waiting OTP card.
3. Workspace tabs: **Salik** | **TARS**
4. Company switcher: available operating companies only (typically ELITE / UNIQUE)
5. Selected workspace body, keyed by company so filters and tables never leak across companies
6. Account settings drawer for authorized managers

## Salik workspace

Reads `GET /integrations/tars/salik` only. Search, filters, sorting, column visibility, density, and pagination operate on the cached snapshot.

Overview shows current balance, verified outstanding, last successful update, last attempt, and synchronization status. Missing or unverified amounts stay `—`, never financial zero.

Feed sections: unpaid trips, parking, trip history, violations. Each section shows its own count and freshness when the snapshot supports it. Partial copy is generated only from `feedAvailability` and snapshot evidence.

**Refresh cached data** reloads the ERP snapshot. It does not start a Salik portal read. **Log in now** is a TARS session action and is not shown as a Salik sync trigger.

When the viewer has `violations.read`, expanded Salik rows may show cached financial linkage: linked contract, customer liability, awaiting reconciliation, collected, needs attention, free crossing, outside the financial period, or integration disabled. Links open the authorized contract or liability. Missing `violations.read` returns empty links.

## TARS workspace

Shows only backend session fields: credentials configured, enabled, dry-run, session status, last login, expiry, username, and last connection problem. `EGRESS_BLOCKED` is shown separately from other login failures. Worker-online and invented connection statistics are not displayed.

## Settings drawer

Portal, company, username, password replacement, enabled, dry-run, and credential status. Existing passwords are never shown. Closing or switching company remounts the form and clears sensitive input. Enabled/dry-run changes stay local until **Save account state**.

Salik dry-run can sign in to the real portal without saving the transaction snapshot. TARS dry-run records portal work without treating it as a live operational result.

## Related

- [Salik read](../04-api-contracts/salik-read.md)
- [TARS integration](../04-api-contracts/tars-integration.md)
- [TARS portal foundation](../04-api-contracts/tars-portal-foundation.md)
