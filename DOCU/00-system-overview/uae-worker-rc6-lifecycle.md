# RC6 portal lifecycle mapping

Diamond Car-In records return time, odometer, fuel and damage while the contract moves from RETOUT to REVIEW. That is the first moment the Close Contract form can be filled.

The observed TARS action is a single Close Contract. There is no separate settlement or cancellation screen in the initial automation scope.

| Diamond operation | When it is queued | Real portal action |
|---|---|---|
| CREATE_RENTAL | Car-Out | Create B2C wizard. Additional drivers stop before any portal write. |
| UPDATE_RENTAL | Renewal | Same edit wizard. Unchanged customer, vehicle and files are not rewritten. |
| RETURN_RENTAL | REVIEW or CLOSED, after Car-In | The only Close Contract submission. Success requires a confirmed inactive match. A still-active TARS contract is not reported complete. |
| SETTLE_RENTAL | CLOSED after approved reconciliation | No portal write. Financial close stays in Diamond. A second Close Contract is rejected with `PORTAL_CLOSE_MAPPED_TO_RETURN`. |

Owner decision still required before any live enablement: confirm that TARS must be closed at Car-In (REVIEW) rather than at Diamond financial close. Until that confirmation, and until RTA authorization is recorded, `reviewedProfiles` stays empty and real writes return `REAL_MUTATION_NOT_AUTHORIZED`.

Read-only acceptance is a separate server grant (`purpose: READ_ONLY_ACCEPTANCE`) limited to login, egress and exact agreement lookup. It cannot create customers, upload files, accept declarations or submit.

Post-submit activation stays blocked with `PORTAL_CONFIRMATION_UNAVAILABLE` because company-header and closed-state selectors were not verified in the ELITE session. The lookup helpers preserve leading zeros and reject a DID copied from the agreement number.