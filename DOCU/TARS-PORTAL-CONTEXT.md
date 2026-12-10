# TARS Portal Automation — project memory

## Milestone (P1–P8 @ `f4c4e90`)

| Gate | Verdict |
|------|---------|
| P1–P7 scope (plate → queue → login → fines → staff UX) | **READY** for continued dev/staging on `haidara_test` |
| Integration (`haidara_test`) | **PASS** — worker 5/5, login 4/4, queue 1/1, create-rental 3/3 (last recorded slice) |
| Unit TARS | **PASS** — 85/85 (last recorded) |
| Isolated Playwright (`npm run test:tars-visual-e2e`) | **PASS** — **11/11** @ `f4c4e90` |
| Production / live RTA portal | **NOT READY** — placeholder selectors; worker dry-run on real portal not signed off |
| Deployment from this branch | **HOLD** — no push/deploy until deployment review |

## Branch / constraints

- `feat/tars-portal-foundation`; work rooted at deployment base `8c3a5ed18b01762c9c24e7d0bf11cfda0c2a7546` through `f4c4e90` (17 commits).
- Stash `p8-all-wip-before-history-rewrite` **retained**; unrelated local WIP not committed.

## History hygiene (vs `8c3a5ed`)

| Check | Result |
|-------|--------|
| `deploy/backups/*.dump` in `8c3a5ed..HEAD` | **None** |
| Committed secrets / `.env` (production credentials) | **None** in diff (only `.env.example` / `*.env.example`) |
| `api/dev/tars-visual-e2e-*` | Present; **404 unless** `TARS_VISUAL_E2E=1` (isolated runner only — not production auth bypass) |
| Scope | TARS portal + related contracts/road-liabilities/plate; no stray milestone artifacts in commits |

## P8 visual E2E (closure)

- `run-tars-visual-e2e.ts`: `next dev -H 127.0.0.1` (HMR/origin), portal seed (`seed-tars-visual-portal-state.ts`), storage-state login probe.
- Playwright: no global `Authorization` header; assertions match live UI (`externalRentalDid`, official ops, AppShell OTP ×2).

## Next

Live portal selectors; staging worker dry-run evidence; deployment review after explicit approval.