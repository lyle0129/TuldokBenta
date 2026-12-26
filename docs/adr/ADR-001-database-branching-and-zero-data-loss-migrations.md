# ADR-001: Database Branching & Zero-Data-Loss Migration Discipline

- **Status:** Implemented
- **Date:** 2026-12-12
- **Applies to:** All v2 Chunks (`00`–`20`)
- **Runbook:** [Neon Database Branching & Prod Cutover](../runbooks/neon-branching-and-prod-cutover.md)

> **Implementation Notes (v2 Shipped):** MultiPOS Ticket 12 (`LEGACY_UNAUTH` removal and `CORS_ORIGIN` allowlist tightening in `backend/config/env.js`) is completed. Total new v2 tables grew from 8 to **12** across 8 additive schema modules loaded by `backend/config/initDB.js`: `v2SoftDeletes`, `v2Permissions`, `v2OfflineConfig`, `v2Expenses`, `v2Workforce`, `v2Payroll`, `v2Commissions`, and `v2LowStock`.

---

## Context

TuldokBenta runs in production on Neon PostgreSQL with live client sales, inventory, service catalogs, payment methods, users, and audit logs. Unlike ORM-based projects with versioned migration runners, **TuldokBenta has no migration tool**: `backend/config/initDB.js` is the single schema source of truth and executes **on every server boot**, calling `process.exit(1)` if any DDL statement fails.

Additionally, codebase inspection revealed that MultiPOS Ticket 12 (`LEGACY_UNAUTH` bypass removal and CORS allowlist tightening) has not yet been cleaned up in `backend/server.js`, `backend/middleware/auth.js`, and `backend/middleware/index.js`.

Refactoring across 6 new feature domains introduces 8 new tables, columns on 7 existing tables, and 5 unique-constraint-to-partial-index swaps. A single non-idempotent statement or poorly ordered constraint swap would either prevent production from booting or risk corrupting live client data.

---

## Decision

### 1. Mandatory Neon Branch Isolation
- All local development connects exclusively to a copy-on-write Neon branch (`dev/v2-refactor`) forked from Neon production `main`.
- Production `DATABASE_URL` is **never** stored in local `.env` files.
- Before merging `feat/v2-refactor` into `MultiPOS-upgrade` (the live Render + Vercel deployment branch), a **fresh** Neon branch (`staging/v2-rehearsal`) MUST be created from the *latest* Neon production `main` and tested through **two consecutive backend boots** to prove both live-data compatibility and idempotency.

### 2. Strict `initDB.js` Zero-Data-Loss Invariants
Every schema addition in `backend/config/initDB.js` MUST obey these 7 rules:

1. **Strictly additive:** Only `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, and `CREATE UNIQUE INDEX IF NOT EXISTS`. Never `DROP TABLE` or `DROP COLUMN` on populated production tables.
2. **Nullable first, backfill second, constrain third:** When adding a required column to an existing table, either provide a safe literal `DEFAULT` (Postgres 11+ metadata-only rewrite) or add it nullable, backfill `WHERE col IS NULL`, and only then `SET NOT NULL`.
3. **Create replacement indexes before dropping old constraints:** When replacing a composite `UNIQUE` constraint with a partial unique index (ADR-002), always create the new partial unique index *first*, then `ALTER TABLE ... DROP CONSTRAINT IF EXISTS <old_name>`, so there is never a boot window without uniqueness protection.
4. **Guard both `duplicate_object` and `duplicate_table`:** Inside `DO $$ BEGIN ... EXCEPTION WHEN ... END $$;` blocks that add constraints backed by indexes, always catch `duplicate_object OR duplicate_table` (PostgreSQL SQLSTATE `42710` / `42P07`), matching `initDB.js:360`.
5. **Use `NOT VALID` on new `CHECK` constraints** applied to pre-existing tables so unexpected historical rows cannot block server boot.
6. **Zero-row-loss guarantee:** `initDB.js` must never run `DELETE` or `TRUNCATE` on any business table.
7. **Shop timezone column:** Add `ALTER TABLE shops ADD COLUMN IF NOT EXISTS timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Manila';` in Chunk `01` so calendar-day queries (EOD overview, daily fold counts, P&L date bucketing) convert UTC `TIMESTAMP` columns deterministically without hardcoding PH time in SQL.

### 3. MultiPOS Ticket 12 Pre-Flight Check (Chunk `00`)
Before starting Phase 2 (Granular Permissions):
- Verify `LEGACY_UNAUTH` is `false` (or unset) in production.
- Complete MultiPOS Ticket 12 (remove `LEGACY_UNAUTH` bypass from `backend/middleware/auth.js`, `backend/middleware/shopScope.js`, `backend/config/env.js`, `backend/server.js`, and replace `cors({ origin: true })` with an explicit `CORS_ORIGIN` allowlist) so no new delegated permission route can ever interact with a synthetic legacy manager user.

### 4. Incremental Module Organization for `initDB.js`
`backend/config/initDB.js` is already 624 lines long. Adding 8 tables and ~25 indexes directly into one function will make it unwieldy and error-prone.
- Split new v2 DDL into clean, ordered helper modules called sequentially at the bottom of `initDB()`:
  - `backend/config/schema/v2SoftDeletes.js` (Phase 1 — Chunk `01`)
  - `backend/config/schema/v2Permissions.js` (Phase 2 — Chunk `05`)
  - `backend/config/schema/v2OfflineConfig.js` (Phase 3 — Chunk `09`)
  - `backend/config/schema/v2Expenses.js` (Phase 4 — Chunk `10`)
  - `backend/config/schema/v2Workforce.js` (Phase 5 — Chunk `15`: `users.manager_id`, `services.fold_count`, `worker_pay_profiles`, `duty_schedules`, `attendance_logs`)
  - `backend/config/schema/v2Payroll.js` (Phase 6 — Chunk `18`: `payslips`, `payroll_adjustments` — must run after `v2Expenses.js` because of `linked_expense_id REFERENCES expenses(id)`)
- Existing lines 1–618 of `backend/config/initDB.js` remain **untouched** (except calling the v2 helpers before `seedFirstSuperAdmin()` completes, or immediately after `audit_log` creation).

---

## Consequences

- **Positive:** Zero risk to live client data during development; deterministic rehearsal against real production data before cutover; modular schema files prevent giant-file hallucinations.
- **Tradeoff:** Keeping additive-only columns and tables means schema cleanup (e.g., removing legacy unused columns) is deferred to a separate post-stabilization release.

---

## Chunk Checklist

- **Chunk `00` — Sandbox Setup & Ticket 12 Check:**
  1. Provision Neon `dev/v2-refactor` branch from `main` per [the runbook](../runbooks/neon-branching-and-prod-cutover.md).
  2. Create Git branch `feat/v2-refactor` and point `backend/.env` to `dev/v2-refactor`.
  3. Confirm `LEGACY_UNAUTH` is disabled in production and clean up Ticket 12 (`LEGACY_UNAUTH` + `CORS_ORIGIN`).
  4. Verify `cd backend; npm test` and `cd webapp/tuldokbenta_web; npm test` pass as baseline.
- **Chunk `20` — Staging Rehearsal & Production Cutover:**
  1. Branch `staging/v2-rehearsal` from live Neon `main` and record baseline table counts.
  2. Boot new backend twice against `staging/v2-rehearsal`; confirm zero errors and unchanged row counts.
  3. Run full end-to-end smoke test across all 3 roles.
  4. Create `backup/pre-v2-cutover`, merge `feat/v2-refactor` → `MultiPOS-upgrade` (auto-deploys Render backend against PROD DB and Vercel frontend).
