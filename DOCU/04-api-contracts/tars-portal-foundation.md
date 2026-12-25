# TARS portal foundation (browser worker)

Portal automation sits beside the official `TarsProvider` HTTP adapter. Contract lifecycle stays Diamond-authoritative; portal jobs mirror `TarsOperation` rows. See [tars-integration.md](./tars-integration.md), [tars-api-scope-matrix.md](./tars-api-scope-matrix.md), [tars-worker-runbook.md](../00-system-overview/tars-worker-runbook.md).

## Architecture

```
Diamond API (Postgres)
  ├─ enqueue TarsPortalJob + TarsOperation (lifecycle poller / fines poller / staff retry)
  ├─ staff routes: staff login challenge, safe input resumption, SSE, evidence read (tars.manage)
  └─ /api/v1/tars-worker/*  (scope tars.worker, API key, optional IP allow-list)

Worker process (Playwright)
  ├─ transport db  → claim/complete via Prisma (colocated)
  └─ transport http → claim/complete/session/ingest/evidence via worker API (UAE host, no DB)
```

## Job kinds and states

```
QUEUED → RUNNING → SUCCEEDED | FAILED | WAITING_INPUT | WAITING_OTP
                  └─ retry ──→ QUEUED (attempt++, dedupe keys unchanged)
```

| Kind | Portal | Hook |
|------|--------|------|
| `LOGIN` | TARS/SALIK | Session + staff OTP handoff |
| `EGRESS_CHECK` | TARS | Geo probe + evidence |
| `CREATE_RENTAL` | TARS | Car-Out triggers one five-step wizard with no renter OTP |
| `UPDATE_RENTAL` | TARS | Signed/active updates |
| `RETURN_RENTAL` | TARS | Car-In custody |
| `SETTLE_RENTAL` | TARS | Close/settle |
| `CANCEL_RENTAL` | TARS | Audit-only after local pending-request delete; not an executable live cancel |
| `PULL_FINES` | TARS | Ticket rows → road liabilities |
| `PULL_SALIK` | SALIK | Excel export → road liabilities |

Dry-run: account `dryRun` or `TARS_PORTAL_DRY_RUN_DEFAULT` stops before final submit; terminal `TARS_DRY_RUN` + `evidenceKey`.

## Flags

| Variable | Default | Notes |
|----------|---------|-------|
| `TARS_PORTAL_ENABLED` | false | Kill switch |
| `TARS_PORTAL_FINES_ENABLED` | false | Salik/fines pollers |
| `TARS_PORTAL_DRY_RUN_DEFAULT` | true | Global dry-run unless account overrides |
| `TARS_WORKER_TRANSPORT` | db | `http` on UAE worker |
| `TARS_WORKER_STANDALONE` | false | true + http ⇒ no `DATABASE_URL` |
| `TARS_WORKER_API_URL` / `TARS_WORKER_API_KEY` | empty | Remote worker |
| `TARS_WORKER_API_IP_ALLOWLIST` | empty | API-side IP guard |
| `TARS_SECRET_KEY` | empty | Encrypt portal secrets (32+ when enabled) |
| `TARS_PORTAL_PROXY_URL` | empty | UAE proxy egress |
| `TARS_EGRESS_EXPECT_COUNTRY` | AE | Egress check |

## Provider modes

| Mode | `TarsProvider` | Portal worker |
|------|----------------|---------------|
| Unconfigured | `TARS_NOT_CONFIGURED` | Jobs not enqueued when account disabled |
| Official HTTP API | Future `TarsHttpProvider` per company | Optional; same operation keys |
| Portal (implemented) | `name=portal`, staff-assisted OTP state | Playwright jobs + fake portal tests |

## Staff / public hook points

- Lifecycle poller enqueues CREATE/UPDATE/RETURN/SETTLE from contract state (electronic + cash).
- `DELETE` pending rental after CREATE success records a non-executable `CANCEL_RENTAL` audit job (no contract FK). Local delete does not authorize official TARS cancellation.
- Staff `POST …/operations/:type/retry` with idempotency.
- Only staff portal login uses an encrypted, single-consumption challenge. [RC5 mapping](../00-system-overview/uae-worker-rc5-mapping.md) covers the single-submit flow.
- Fines/Salik: scheduled `PULL_*` jobs; ingest via road-liability pipeline (TARS vs RTA `sourceKey` dedupe).

## Plate identity (P1)

Secondary UAE plate parsing for fines matching — unchanged; see git history in this file’s P1 section in CHANGELOG.

## Selectors

Synthetic tests override selectors with `TARS_PORTAL_SELECTORS_FILE`. The default worker bundle ships ELITE discovery **candidates** (see [tars-real-portal-selectors.md](./tars-real-portal-selectors.md)). LIVE execution still requires an authorized profile hash in `uae-policy.ts`.
