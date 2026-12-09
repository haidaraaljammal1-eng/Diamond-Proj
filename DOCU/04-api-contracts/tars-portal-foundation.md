# TARS portal foundation (P1)

P1 adds plate parsing and secondary matching plus inactive configuration only.
It does not implement browser automation, a provider, a worker, routes, schema,
credentials, account persistence, or changes to contract/signing behaviour.
See [official integration](./tars-integration.md) for current provider behavior.

## Plate identity

Existing ID/exact matches keep their precedence and behavior. The secondary
lookup parses UAE emirate aliases, formatting separators and Arabic digits.
Code + number must identify one vehicle without contradictory known emirates.
Number-only fallback requires uniqueness fleet-wide. Ambiguous rows remain
unmatched. Stored plate text is retained for matched fallback fingerprints.
Unrecognized/custom values are not used for secondary matching. Leading zeroes
are retained. The fleet scan selects only id and plate number; no writes/migration.
Category is not currently represented in vehicle identity; verify portal semantics
before enabling ingestion. The existing exact-match precedence is unchanged.

## Inactive configuration

| Variable | Default |
|---|---|
| TARS_PORTAL_ENABLED | false |
| TARS_PORTAL_REQUIRE_RENTER_OTP | false |
| TARS_PORTAL_FINES_ENABLED | false |
| TARS_PORTAL_DRY_RUN_DEFAULT | true |
| TARS_PORTAL_PROXY_URL | empty (secret-bearing, do not log) |
| TARS_EGRESS_EXPECT_COUNTRY | AE |
| TARS_WORKER_TRANSPORT | db |
| TARS_WORKER_API_URL | empty, HTTPS when supplied |
| TARS_WORKER_API_KEY | empty (secret) |
| TARS_WORKER_CONCURRENCY | 1 |
| TARS_SECRET_KEY | empty, min 32 characters when enabled |

No account can be active in P1. Future dry run stops before final submit and
must not record successful external execution. No actual dry-run worker exists yet.

## Planned integration (not implemented)

Keep `TarsProvider` swappable and company-scoped. A later state-derived poller
will detect active rental links, open a rental and attach renter/licence details
when available, or wait if the portal requires those details upfront. Renewal,
return and close map to update, return and settle respectively. Cancellation
needs a durable job before the pending-contract deletion. No TARS states are
added to the contract lifecycle. Fines and tolls will enter the existing road
observation ingestion and use custody attribution. The remote UAE worker will
use a scoped TLS API; Postgres stays private. Selectors remain unknown pending
screenshots; verify portal permission and login behavior before live use.