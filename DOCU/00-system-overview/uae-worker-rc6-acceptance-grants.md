# RC6 office acceptance grants

Office read-only work uses server-issued grants in `tars_uae_acceptance_grants`, not DEMO queue prefixes.

## Grant fields

- `companyId` and `deviceId` bind the grant to one enrolled worker.
- `origin` must be `https://tars.rta.ae` for production acceptance.
- `purpose` is `READ_ONLY_ACCEPTANCE` only in this release.
- `operations` lists allowed job kinds: `LOGIN`, `EGRESS_CHECK`, `LOOKUP_AGREEMENT`.
- `expiresAt` and `revokedAt` enforce time and operator revocation.

## Job queue

Authorized jobs use `dedupeKey` prefix `uae-accept:` and carry `acceptanceGrantId` plus a server-stamped `grant` snapshot at enqueue time. The worker API re-validates the snapshot against the database row on every mutating call.

## Polling

`LIVE_READ_ONLY` polling is enabled only when `TARS_PORTAL_ENABLED` is on, the device binding matches, and an active grant exists. DEMO polling and production staff queues remain isolated.

## Migration

`20261215120000_uae_acceptance_lookup` adds `LOOKUP_AGREEMENT` to `TarsPortalJobKind` and creates `tars_uae_acceptance_grants`.

## Office engine boundary

Acceptance `engine.cjs` is built with an esbuild alias that replaces `lookup-agreement.read` with a compile-time no-op. The build fails if the bundle still contains `TARS_ACCEPTANCE_HARNESS` or `harnessMatches`. Backend harness rows remain gated by `NODE_ENV=test`.

## Package

Shipped acceptance candidate: `Diamond-UAE-Worker-1.0.0-rc.6.1.1-acceptance-win-x64`. Prior `1.0.0-rc.6.1` and earlier RC6 ZIPs on disk are preserved unchanged.