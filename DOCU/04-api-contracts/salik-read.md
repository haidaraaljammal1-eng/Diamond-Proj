# Salik monitor — development handoff

The monitor is a read-only pilot in the existing Dubai Windows worker. It is disabled by default.
It does not settle charges, write a RoadLiability or start TARS contract operations.
There is no Android component. Keep real exports, credentials, device IDs and screenshots out of Git.

## Apply and verify offline

Use a clean worktree based on origin/feat/diamond-uae-worker. From its root run
`git apply --check <local-patch>` before `git apply <local-patch>`. Do not apply twice.
The frontend panel lives on the existing integrations screen. It has separate company tabs,
a balance, latest status, four independent lists, and a Dubai timestamp for each.
Existing tars.manage or tars.operate and assigned-company restrictions apply.

In APP/backend, install locked dependencies and run these checks with a guarded test database.
The new migration creates only salik_account_reads and salik_notice_keys. Generate Prisma Client
after applying the schema. The backend runtime image includes python3-xlrd for BIFF8.
For local backend development, Python 3.10+ and xlrd 2.x must be available to python3 -I
(Windows uses python -I). There is no Python dependency on the office worker.

- npx prisma validate
- npx prisma generate
- npm run typecheck
- npm run build
- node --import tsx --test tests/unit/salik-monitor.test.ts tests/unit/salik-regression.test.ts tests/unit/salik-tick.test.ts tests/salik/scope.test.ts
- With `RUN_INTEGRATION=true`, `TEST_DATABASE_URL` on `127.0.0.1/haidara_test`, and `tests/helpers/integration-bootstrap.ts` preloaded, run `node --import tsx --import tests/helpers/integration-bootstrap.ts --test tests/integration/salik-read-pipeline.integration.test.ts` for `begin` / `finish` and synthetic observation fixtures (no live portal).
- With SALIK_TEST_ACCOUNT set locally, node --import tsx tests/salik/check-export.ts <private-local-XLS>
- Run backend targeted lint, TARS regression suites, isolated PostgreSQL migration and grant tests.
- Run frontend typecheck, lint, build and an AR/EN permissions and company-switch test.
- Build a **development** worker package from current `APP/backend` HEAD with
  `node uae/build.cjs <fresh-out> <NODE-LICENSE>` (no `--acceptance`). DEMO console tests
  (`npm run test:uae-packaged` with `DIAMOND_TEST_PAYLOAD` pointing at `payload/`) require a
  build **without** `acceptance-only`. Acceptance packages reject DEMO loopback config by design.
- Confirm `payload/engine.cjs` includes `pollSalik` / `readSalik`. Verify TARS-only permissions
  still reject Salik reads.

## Gates for a supervised pilot

Keep all switches off until the portal owner authorizes the read-only pilot. Retain the existing
worker registration, worker scope, TLS, IP allowlist, trusted-proxy settings and master portal
switch. Never enable other portal operations to test Salik. The Salik read permission is
independent from TARS read grants, which never authorize Salik credentials.

- Server-only SALIK_READ_ENABLED defaults to false. Off disables scheduling. Only the
  LIVE_READ_ONLY office package may request the new capability.
- Extend the existing matching TARS_UAE_DEVICES entry with salikCompanies, an array of the
  locally verified operating company IDs. Keep its original TARS company unchanged.
- SALIK_READ_GRANTS is server-only JSON. Each entry contains device (bound UUID), prefix
  (bound worker key prefix), companyId (integer), code (ELITE or UNIQUE), account (expected
  Salik account number string), ip (exact trusted office egress IP observed by the API),
  expires (UTC ISO string with Z). Entries must have distinct accounts, codes and company IDs.
  Restrict initial authorization to one company. Never trust a client-supplied forwarding header.
- Confirm the office IP is approved and UAE-based before granting access. The Salik grant enforces
  that exact address. It does not infer geography from an IP or reuse TARS egress results.
- Use the existing encrypted SALIK portal account configuration for each company. Enable only
  the account being tested and retain dryRun for acceptance. The API returns credentials over
  the authenticated worker channel for one leased pass. The worker keeps the session in a
  company-specific non-persistent context. Never log request bodies, response bodies, or
  browser traces. Keep the office device and its local storage secured. When revoking a device,
  remove its grants and restart the service to close any open browser contexts.

## Runtime

- A worker health response advertises the capability only for an active grant. One lease per
  UTC hour is issued via POST /api/v1/tars-worker/salik/begin during minutes 0–55 of that hour
  (the service rejects attempts in the final four minutes). UNIQUE gets even hours, ELITE odd.
  An unavailable company never transfers its slot. A completed slot waits for the next hour;
  a stale `READING` lease may be reclaimed in the same hour.
- POST /api/v1/tars-worker/salik/finish verifies the same worker, account and lease. The
  server checks the export account, totals, dates and references. All amounts are integer fils.
  Dry runs store status only. Live reads update a bounded latest snapshot per source. Old
  snapshots remain visible with timestamps on missing sources. A report-count discrepancy
  produces a warning and retains an older complete report if available.
- GET /integrations/tars/salik serves assigned snapshots. Trip history and parking target
  the last seven days. Pending cards and violations use their own portal views. A reference
  must be present. Empty HTML, unsupported tables and unknown pagination must be investigated.
  There is no inference that absence means payment. Trip lists are separate views and never
  added together. The first accepted non-dry snapshot per feed seeds notification dedupe.
  Subsequent new pending tolls, outstanding parking and violations trigger one best-effort
  count summary through the existing notification service. Notification delivery is not retried.
- **Parking rows** ( `/ar/account/trips#parking` ) use **رقم العملية** as the stable `ref`.
  Main table fields: التاريخ، المدة، اللوحة، الموقع، المنطقة، المبلغ (total), المبلغ المستحق
  (outstanding). Expanded detail fields: الخدمة، وقت الدخول، وقت الخروج، رقم البطاقة،
  المبلغ المدفوع. All money is integer **fils** server-side; `paid + due` must equal `amount`.
  Each sync replaces the parking feed for that company account. `salik_notice_keys` dedupes
  notifications per `accountId` (company portal account) + `source` + `reference`, so payment-
  status changes on the same operation reference do not create duplicate notice rows.
- The legacy synthetic Salik enqueue is skipped while the independent read switch is on.
  TARS operations and the normal TARS read grant remain separate.

## Remaining verification

Browser locators are candidates derived from Arabic screenshots. Test them with an authorized
office dry-run before deployment. Check the actual date picker, downloadable report response,
parking row expansion, violation reference and pagination, both login redirects and challenge
handling, identity on each screen, two-hour expiry, and isolation between companies.
Do not log in repeatedly when challenged. Test legitimate empty history and multiple pages.
The attachment had 255 unique rows versus a portal count of 256. Determine whether identical
filters and simultaneous reads reconcile the discrepancy. Missing or unknown fields are
partial results. No financial attribution or automated payments are enabled.
