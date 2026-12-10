# TARS worker runbook

Operations for the browser worker and remote UAE host. Architecture: [tars-portal-foundation.md](../04-api-contracts/tars-portal-foundation.md). API detail: `APP/backend` OpenAPI tag **TARS Worker API**.

## Topology

| Mode | Where | DB | Pollers |
|------|--------|-----|---------|
| `db` | Colocated with API Postgres | `DATABASE_URL` | Worker in-process lifecycle + fines cycles |
| `http` | UAE office PC / UAE VPS / UAE proxy egress | **None** (`TARS_WORKER_STANDALONE=true`) | `POST /api/v1/tars-worker/lifecycle-cycle` + `fines-cycle` |

**Memory:** Contabo 8GB staging runs API + OCR (~5GB). Run Chromium worker on a **separate UAE machine** (`deploy/docker-compose.tars-worker.yml` profile `remote-uae`).

## Kill switch

Set `TARS_PORTAL_ENABLED=false` on API and worker; drain jobs (`QUEUED`/`RUNNING` fail closed on next claim). Portal accounts can stay `enabled: false` per company.

## Credentials

Staff enter portal username/password in **Settings → TARS portal** (encrypted at rest). Worker fetches via `GET /api/v1/tars-worker/account-secrets` only while holding the job lease.

## API key rotation

1. Create new `apiKey` with scope `tars.worker` on the API host.
2. Update `TARS_WORKER_API_KEY` on the UAE worker; restart worker.
3. Revoke old key after one poll cycle.

## Nginx allow-list (API host)

```nginx
location /api/v1/tars-worker/ {
  allow 203.0.113.50;   # UAE worker egress
  deny all;
  proxy_pass http://127.0.0.1:3000;
  proxy_set_header Authorization $http_authorization;
  proxy_set_header Idempotency-Key $http_idempotency_key;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

Also set `TARS_WORKER_API_IP_ALLOWLIST` to the same IP(s).

## Start / stop

```bash
cd deploy
docker compose -f docker-compose.tars-worker.yml --profile remote-uae up -d
docker compose -f docker-compose.tars-worker.yml --profile remote-uae stop
```

Env template: `deploy/tars-worker.env.example`.

## Dry-run → live

1. Keep `TARS_PORTAL_DRY_RUN_DEFAULT=true` and account `dryRun=true`.
2. Verify jobs end with `TARS_DRY_RUN` and staff can open **Evidence**.
3. Flip account `dryRun=false` for one company; monitor `TarsPortalJob` + `TarsOperation`.
4. Enable `TARS_PORTAL_FINES_ENABLED` only after login + selector smoke on fake portal.

## `TARS_SECRET_KEY` rotation

1. Generate new 32+ char secret; set on API `.env` and restart API.
2. Re-save portal credentials in UI (re-encrypts blobs) or run approved migration script — **never** log secrets.
3. Update worker env if it decrypts local evidence (normally API stores evidence).

## Evidence retention

Files under `{FILE_STORAGE_DIR}/tars-evidence/{evidenceKey}/`. Remote workers upload via `POST /api/v1/tars-worker/evidence`. Rotate/archive per ops policy; not customer PII beyond masked HTML.

## Incidents

| Symptom | Action |
|---------|--------|
| `PORTAL_UI_CHANGED` / `SELECTOR_NOT_CONFIGURED` | Capture fresh screenshots; update placeholder selectors JSON (`TARS_PORTAL_SELECTORS_FILE`); redeploy worker image only. |
| Login / staff OTP loop | Check `portal-login-otp` handoff; confirm Pushover/in-app notification; clear OTP via admin; inspect `WAITING_OTP` jobs. |
| Renter OTP timeout | Staff **Renter OTP** dialog; verify CREATE job `WAITING_INPUT` / `RENTER_OTP` stage. |
| Egress blocked | Confirm UAE IP; set `TARS_PORTAL_PROXY_URL` if using UAE proxy; run `EGRESS_CHECK` job. |

## Open questions

- Live RTA/TARS selectors unverified (placeholders).
- Whether portal allows CREATE before renter data (two-phase OPEN → ATTACH documented; confirm on staging screenshots).
- Official API credentials separate from portal login when RTA HTTP API is enabled.