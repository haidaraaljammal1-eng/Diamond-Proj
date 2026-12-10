# TARS Portal Automation — project memory

## Branch / constraints

- `feat/tars-portal-foundation`; integration `haidara_test`; P6+ not started; Docker smoke deferred to P8

## P4 (done) — `tars-worker`

Playwright worker (`809114f` + audit `38fb0ba`): db/http transports, `EGRESS_CHECK`, worker HTTP API, fake portal fixture, deploy artifacts.

## P5 (done) — login + staff OTP handoff

| Area | Detail |
|------|--------|
| Worker | `flows/login.flow.ts` (TARS/Salik selectors, session reuse, OTP poll via `StaffHandoffOtpSource`, notify `tars.login_otp_required` + Pushover) |
| Staff API | `/integrations/tars/*` — sessions, login enqueue, OTP submit (encrypted 3m TTL, audit without code), SSE stream (2s DB poll), accounts CRUD hints-only |
| Frontend | `modules/tars-session` — banner, OTP card, integrations page, SSE + 3s poll fallback, AR/EN |
| Tests | `tars-worker-login.integration.test.ts` (success, reuse, invalid OTP, timeout); `tars-portal-login-otp.integration.test.ts` (expiry, concurrent consume); unit OTP/evidence/RBAC; store test; `e2e/tars-session.visual.spec.ts` (mocked API, needs stack + `PLAYWRIGHT_*`) |

**P5 audit (`eb83a62` → fixes):** atomic OTP consume (`updateMany`); clear OTP column after submit even on portal reject; fake portal rejects wrong OTP; staff handoff uses consume-only; ESLint OTP countdown + visual spec under `e2e/`.

Selectors remain `PLACEHOLDER_PENDING_SCREENSHOTS` in repo; fake portal tests use `TARS_PORTAL_SELECTORS_FILE`.

## Next (P6)

Portal rental flows (CREATE/UPDATE/etc.) — not started.