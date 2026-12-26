# Phase 16 migration and rollback checklist

Use disposable databases only. Never run this rehearsal against operational `haidara`, `diamond`, or port `5432`.

Published baseline: `f2e53d7c32d4c148d0cd931d420f37d7b25c98c1`.

## Safe deployment order

1. Take a verified `pg_dump -Fc` of the current database and prove restore on a throwaway instance.
2. Stop the old application. Do not leave a pre-fils backend or frontend running against the upgraded schema.
3. Apply Phase 15/16 migrations in timestamp order:
   - `20261225120000_road_liability_fils_parking`
   - `20261226010000_salik_financial_ingest`
   - `20261226020000_salik_financial_attach`
   - `20261226120000_phase16_blocked_recovery_index`
4. Confirm historical whole-AED road amounts converted once (`4` → `400` fils). Confirm already-fils values and unrelated whole-AED fields such as rental `agreedAmount` are unchanged.
5. Confirm enums, unique constraints, and indexes exist, including `salik_canonical_events_attachStatus_updatedAt_idx`.
6. Start only the fils-aware application. Keep `SALIK_FINANCIAL_INGEST_ENABLED=false` and `SALIK_FINANCIAL_ATTACH_ENABLED=false`.
7. Verify `/health` or `/` liveness, staff login, and a read of one converted liability.

Fresh install still uses `scripts/fresh-database-baseline.mjs` on an allowlisted name (`diamond_staging` or `diamond_fresh_<suffix>`), then `prisma migrate deploy` for post-boundary migrations. Do not replay historical migrations in name order on an empty PostgreSQL 12 database.

## What is not safe

- Rolling back only the application image after the fils conversion. Old code would display `400` as AED 400 instead of AED 4.00.
- Running `prisma migrate reset` against development or production.
- Enabling financial ingest or attach as part of the schema upgrade.
- Pointing the new application at converted data while any old replica is still serving traffic.

## Rollback

1. Disable Salik read, TARS portal, Stripe webhooks, and financial flags.
2. Stop the new application.
3. Restore the pre-migration dump taken in step 1.
4. Start the previous application against the restored whole-AED data.
5. Verify one historical liability still shows the original AED amount.

If the dump is missing or restore is unproven, do not attempt an in-place reverse conversion. Forward-fix on the fils-aware application.

## Rehearsal evidence

Disposable rehearsal on `127.0.0.1:5435` upgraded a published-schema database, converted AED once, redeployed idempotently, applied the sealed fresh baseline, restored the pre-migration dump, and started the application after migrations.
