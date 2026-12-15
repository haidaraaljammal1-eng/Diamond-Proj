# RC6 office observations still required

These items were not confirmed in the ELITE discovery session. Do not invent selectors for them. Record the live control only after it is visible on the authorized company.

| Observation | What to record | Do not record |
|---|---|---|
| Authenticated company | The visible company name control and the exact text that distinguishes ELITE from UNIQUE | A customer name or a staff name |
| Agreement lookup | The result row that matches the full agreement number, including leading zeros, and the href that contains `B2C:` | A DID typed from the agreement number |
| Active contract | The status text or marker shown for a contract that is still open | A guessed CSS class |
| Closed contract | The status text or marker shown after Close Contract | A success message that does not identify the agreement |
| PDF upload | Whether the signed agreement file input accepts `application/pdf` and which error appears when it does not | File contents or attachment ids |
| GCC country | The label text of each of the two `gcc_id_issued_country` controls, identity versus driving licence | A new id that was not on the form |
| UNIQUE | The same dashboard, search and company marker while signed in as UNIQUE | ELITE evidence reused as UNIQUE proof |
| Salik rows | The expanded row cells for date, time, transaction id, gate, direction and amount, including a zero-amount row | A second financial charge |

Login, OTP, dashboard, create, update and close selectors already captured for ELITE stay in `DOCU/04-api-contracts/tars-real-portal-selectors.md`.

Close Contract remains mapped to Car-In (`RETURN_RENTAL`) until the owner confirms that timing. Financial settlement must not submit Close Contract again. A denied or unconfirmed close stays a failure (`REAL_MUTATION_NOT_AUTHORIZED`, `PORTAL_CONFIRMATION_UNAVAILABLE`, or `PORTAL_CLOSE_MAPPED_TO_RETURN`) and is not a successful return.