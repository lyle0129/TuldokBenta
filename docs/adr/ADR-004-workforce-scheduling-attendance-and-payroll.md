# ADR-004: Workforce Scheduling, Attendance & Payroll / Payslip Tracker

- **Status:** Implemented (with post-ADR refinements)
- **Date:** 2026-12-12
- **Chunks:** `15`, `16`, `17`, `18`, `19`
- **Depends on:** [ADR-001](ADR-001-database-branching-and-zero-data-loss-migrations.md), [ADR-002](ADR-002-soft-deletes-and-trash-recovery.md), [ADR-003](ADR-003-granular-manager-permissions.md), [ADR-007](ADR-007-universal-expenses-csv-import-pnl-and-xlsx-export.md) *(for Chunk 18 Post-to-Expenses link)*

> **Implementation Notes (v2 Shipped):** Extended with a generic per-shop Commission Engine (`commission_types`, `service_commissions`, `worker_commission_rates`) and per-item sales commissions (`item_sales` with `calc_mode = 'fixed_amount'`); remainder pooling for per-worker commission/fold overrides (`resolveRowCommissionOverride` / `buildDailyCommissionPools`); multi-shop Duty Schedule & Attendance calendar/list views with shared shop color coding; compact 7-column mobile calendar grids (`md:hidden`) with tap-to-open Day Modals across Attendance, Duty Schedule, and My Schedule; cross-shop salary/duty assignment; per-account Shop Time Clock allowlist (`kiosk_clock_in_workers`); 60-minute default break; and client-side pagination on Attendance list (20/page), MyAttendance (20/page), PayslipsPanel (15/page), AdjustmentsPanel (15/page), and MyPayslips (10/page).

---

## Context

Shop managers currently coordinate worker rosters, daily attendance, overtime, fold commissions, cash advances, and irregular-interval salary payouts outside TuldokBenta (in chat and spreadsheets). Looking at real historical salary entries from Spincredible's expense sheet:
- Payout ranges vary by availability (e.g., `01/20–01/26`, `04/28–05/13`, `05/28–06/15`) rather than fixed 15th/30th cutoffs.
- Workers earn a **basic daily wage** (including **half-days**, e.g. `0.5` day), **hourly OT**, and **fold commissions** where each worker can have a **different fold rate**.
- On busy days, **2 (or more) workers** may be on duty at the same shop, requiring the day's total folds to be **split among the on-duty workers**.
- Mid-period **Cash Advances (`CA`)** (sometimes paid back in 2 installments / "2 gives") and **cashier shortages** are deducted from payslips.
- In the current schema, laundry services (`Full Service`, `Fold`, `Wash`, `Dry`) are generic rows in `services` with no fold-eligibility attribute.

---

## Decision

### 1. Manager ↔ Worker Relationship (Shop-Based + Optional Explicit Manager)
- Add `manager_id` to `users`:
  ```sql
  ALTER TABLE users ADD COLUMN IF NOT EXISTS manager_id INT NULL REFERENCES users(id);
  CREATE INDEX IF NOT EXISTS idx_users_manager_id ON users (manager_id) WHERE manager_id IS NOT NULL;
  ```
- **Scoping rule:** On active shop `req.shopId`, Workforce & Payroll endpoints scope eligible workers by `role = 'worker'`, `is_active = TRUE`, and `users.manager_id IS NULL OR users.manager_id = req.user.id` (**independent of `user_shops`**), because shops often encode sales using a shared shop account while human worker accounts may only be assigned to a single shop in `user_shops`.
  - Single-manager shops work immediately with zero manual linking (`manager_id IS NULL`).
  - Multi-manager shops can assign specific workers to specific managers via `/admin/users` (or automatically when a manager creates a worker under `workers.manage`).
  - `super_admin` sees and manages all active `worker` accounts on `req.shopId` (also independent of `user_shops`). Worker self-service `/mine` read endpoints return the worker's own records across all shops with `shop_name`.

### 2. Service Fold Tagging (Universal & Backwards-Safe)
- Add `fold_count` to `services`:
  ```sql
  ALTER TABLE services ADD COLUMN IF NOT EXISTS fold_count INT NOT NULL DEFAULT 0;
  ```
- Managers configure `fold_count` per service in `/services` (e.g., `Full Service = 1`, `Fold = 1`, `Wash = 0`, `Dry = 0`; non-laundry shops simply leave it `0`).
- **Historical & Future Accuracy:**
  - When a new sale is created/edited, the service line written into `items` JSONB optionally snapshots `fold_count` (e.g. `{ type: "service", service_name: "Full Service", qty: 1, price: "170.00", fold_count: 1 }`).
  - For pre-v2 historical sales (where `line.fold_count` is absent), the fold query falls back to the shop's current `services.fold_count` matched by `service_name`.

### 3. Workforce & Payroll Schema (`v2Workforce.js` & `v2Payroll.js`)

Split into two schema helpers so Phase 5 (`v2Workforce.js`, Chunk `15`) has zero dependency on `expenses`, while Phase 6 (`v2Payroll.js`, Chunk `18`) runs strictly after `v2Expenses.js` (`linked_expense_id REFERENCES expenses(id)`).

#### `backend/config/schema/v2Workforce.js` (Chunk `15`)

```sql
-- 1. Per-worker, per-shop compensation rates
CREATE TABLE IF NOT EXISTS worker_pay_profiles (
  id SERIAL PRIMARY KEY,
  shop_id INT NOT NULL REFERENCES shops(id),
  user_id INT NOT NULL REFERENCES users(id),
  daily_rate DECIMAL(10,2) NOT NULL DEFAULT 0,
  ot_hourly_rate DECIMAL(10,2) NOT NULL DEFAULT 0,
  fold_rate DECIMAL(10,2) NOT NULL DEFAULT 0,
  standard_shift_hours DECIMAL(4,2) NOT NULL DEFAULT 8.00,
  half_day_threshold_hours DECIMAL(4,2) NOT NULL DEFAULT 4.00,
  updated_by INT NULL REFERENCES users(id),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (shop_id, user_id)
);

-- 2. Monthly duty schedule (roster)
CREATE TABLE IF NOT EXISTS duty_schedules (
  id SERIAL PRIMARY KEY,
  shop_id INT NOT NULL REFERENCES shops(id),
  user_id INT NOT NULL REFERENCES users(id),
  duty_date DATE NOT NULL,
  shift_label VARCHAR(50) NOT NULL DEFAULT 'Full Day',
  start_time TIME NULL,
  end_time TIME NULL,
  notes TEXT NULL,
  created_by INT NULL REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (shop_id, user_id, duty_date)
);
CREATE INDEX IF NOT EXISTS idx_duty_schedules_shop_date ON duty_schedules (shop_id, duty_date);
CREATE INDEX IF NOT EXISTS idx_duty_schedules_user_date ON duty_schedules (user_id, duty_date);

-- 3. Flexible Time In / Time Out & Daily Attendance
CREATE TABLE IF NOT EXISTS attendance_logs (
  id SERIAL PRIMARY KEY,
  shop_id INT NOT NULL REFERENCES shops(id),
  user_id INT NOT NULL REFERENCES users(id),
  work_date DATE NOT NULL,
  time_in TIMESTAMP NULL,
  time_out TIMESTAMP NULL,
  break_minutes INT NOT NULL DEFAULT 0,
  day_fraction DECIMAL(3,2) NOT NULL DEFAULT 1.00,
  ot_hours DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  fold_share_override DECIMAL(8,2) NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'worker'
    CHECK (source IN ('worker', 'manager')),
  notes TEXT NULL,
  edited_by INT NULL REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  deleted_by INT NULL REFERENCES users(id),
  delete_reason VARCHAR(255) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_shop_user_date_active_unique
  ON attendance_logs (shop_id, user_id, work_date)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_attendance_shop_date
  ON attendance_logs (shop_id, work_date)
  WHERE deleted_at IS NULL;

```

#### `backend/config/schema/v2Payroll.js` (Chunk `18` — runs after `v2Expenses.js`)

```sql
-- 4. Arbitrary-period Payslips
CREATE TABLE IF NOT EXISTS payslips (
  id SERIAL PRIMARY KEY,
  shop_id INT NOT NULL REFERENCES shops(id),
  user_id INT NOT NULL REFERENCES users(id),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'finalized', 'paid')),
  daily_rate_snapshot DECIMAL(10,2) NOT NULL,
  ot_hourly_rate_snapshot DECIMAL(10,2) NOT NULL,
  fold_rate_snapshot DECIMAL(10,2) NOT NULL,
  total_days DECIMAL(6,2) NOT NULL DEFAULT 0,
  basic_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
  total_ot_hours DECIMAL(6,2) NOT NULL DEFAULT 0,
  ot_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
  total_folds DECIMAL(8,2) NOT NULL DEFAULT 0,
  fold_commission DECIMAL(12,2) NOT NULL DEFAULT 0,
  gross_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
  total_additions DECIMAL(12,2) NOT NULL DEFAULT 0,
  total_deductions DECIMAL(12,2) NOT NULL DEFAULT 0,
  net_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
  daily_breakdown JSONB NOT NULL DEFAULT '[]',
  linked_expense_id INT NULL REFERENCES expenses(id),
  paid_at TIMESTAMP NULL,
  notes TEXT NULL,
  created_by INT NULL REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  deleted_by INT NULL REFERENCES users(id),
  delete_reason VARCHAR(255) NULL,
  CHECK (period_end >= period_start)
);
CREATE INDEX IF NOT EXISTS idx_payslips_shop_period
  ON payslips (shop_id, period_end DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_payslips_user_period
  ON payslips (user_id, period_end DESC)
  WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_payslips_linked_expense_unique
  ON payslips (linked_expense_id)
  WHERE linked_expense_id IS NOT NULL AND deleted_at IS NULL;

-- 5. Cash Advances, Shortages, Bonuses & Deductions
CREATE TABLE IF NOT EXISTS payroll_adjustments (
  id SERIAL PRIMARY KEY,
  shop_id INT NOT NULL REFERENCES shops(id),
  user_id INT NOT NULL REFERENCES users(id),
  adjustment_date DATE NOT NULL,
  type VARCHAR(25) NOT NULL
    CHECK (type IN ('cash_advance', 'shortage', 'bonus', 'other_deduction')),
  amount DECIMAL(10,2) NOT NULL CHECK (amount > 0),
  notes TEXT NULL,
  payslip_id INT NULL REFERENCES payslips(id),
  linked_expense_id INT NULL REFERENCES expenses(id),
  created_by INT NULL REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  deleted_by INT NULL REFERENCES users(id),
  delete_reason VARCHAR(255) NULL
);
CREATE INDEX IF NOT EXISTS idx_payroll_adj_shop_user_unsettled
  ON payroll_adjustments (shop_id, user_id, adjustment_date)
  WHERE payslip_id IS NULL AND deleted_at IS NULL;
```

### 4. Automatic Computation Engine (`backend/utils/payrollCalc.js`)
All math lives in a pure, side-effect-free module covered by `node --test` + `fast-check` property tests:

1. **Auto-suggest `day_fraction` & `ot_hours` from Time In / Time Out:**
   - `netHours = max(0, (time_out - time_in) / 3600000 - break_minutes / 60)`
   - If `netHours === 0`: `day_fraction = 0`, `ot_hours = 0`.
   - Else if `netHours <= half_day_threshold_hours` (default `4.0`): `day_fraction = 0.50`, `ot_hours = 0`.
   - Else: `day_fraction = 1.00`, `ot_hours = round2(max(0, netHours - standard_shift_hours))`.
   - When a manager manually encodes a shift without timestamps (or edits values), the manager's explicit `day_fraction` and `ot_hours` take precedence and are never overwritten.

2. **Daily Fold Count & Equal Split Across On-Duty Workers:**
   - For each `(shop_id, work_date)` in `[period_start, period_end]`:
     - Query non-deleted `open_sales` and `closed_sales` where `(created_at AT TIME ZONE 'UTC' AT TIME ZONE shop.timezone)::date = work_date`.
     - Sum `(Number(line.fold_count ?? serviceFoldMap[line.service_name] ?? 0)) * (Number(line.qty) || 1)` across all `service` lines → `shop_day_folds`.
     - Count active `attendance_logs` on `(shop_id, work_date)` with `day_fraction > 0` → `on_duty_count`.
     - Worker's default fold share = `on_duty_count > 0 ? round2(shop_day_folds / on_duty_count) : 0`.
     - If `attendance.fold_share_override !== null`, use `Number(attendance.fold_share_override)` instead.
     - Worker's daily fold commission = `round2(effective_fold_share * worker.fold_rate)`.
     - *Example:* 25 folds on a day with 2 on-duty workers (Worker A `fold_rate = ₱10`, Worker B `fold_rate = ₱12`): each receives `12.5` folds → Worker A gets `₱125.00`, Worker B gets `₱150.00`.

3. **Period Totals & Deductions:**
   - `basic_pay = round2(sum(day_fraction * daily_rate))`
   - `ot_pay = round2(sum(ot_hours * ot_hourly_rate))`
   - `fold_commission = round2(sum(effective_fold_share * fold_rate))`
   - `gross_pay = round2(basic_pay + ot_pay + fold_commission)`
   - `total_additions = round2(sum(bonus adjustments))`
   - `total_deductions = round2(sum(cash_advance + shortage + other_deduction adjustments))`
   - `net_pay = round2(gross_pay + total_additions - total_deductions)`
   - When a payslip transitions to `finalized` or `paid`, `daily_breakdown` JSONB and rate snapshots are frozen so future rate changes or service edits never alter historical payslips.

### 5. One-Click "Post to Expenses" & Accounting Clarity
- When finalizing or marking a payslip as `paid`, the UI offers an opt-in checkbox: **"Post Net Pay to Expenses (Salary)"**.
- If checked (and `linked_expense_id IS NULL`), the backend runs a single `sql.transaction([...])`:
  1. Ensures/resolves the shop's `"Salary"` category in `expense_categories` (creating it if absent).
  2. Inserts into `expenses`: `expense_date = paid_date || period_end`, `category_name = 'Salary'`, `amount = payslip.net_pay`, `source = 'payroll'`, `notes = "Salary <full_name> <period_start> to <period_end>"`.
  3. Updates `payslips.linked_expense_id = newExpense.id`.
  4. Writes transactional `auditQuery` (`payslip.finalize` / `payslip.pay` + `expense.create`).
- **Avoiding Cash Advance double-counting:**
  - When a manager logs a `cash_advance` in `payroll_adjustments`, they may also optionally post that cash disbursement as an Expense on the date handed out (`payroll_adjustments.linked_expense_id`).
  - Because `payslips.net_pay` already subtracts settled Cash Advances, posting `net_pay` on payday records only the *remaining cash paid out*, keeping total Salary Expenses 100% reconciled with actual cash outflow!
  - Supporting `"2 gives"` (installment CAs): managers can record two separate adjustment rows (e.g., ₱2,500 + ₱2,500) and attach only one to the current payslip while leaving the second unsettled for the next payout.

### 6. API & Frontend Surfaces
All endpoints mount behind `requireRealAuth, resolveShop`:
- **Pay Profiles (manager+):** `GET /api/payroll/profiles`, `PUT /api/payroll/profiles/:userId`
- **Schedules:**
  - Manager+: `GET /api/schedules?month=YYYY-MM`, `PUT /api/schedules/bulk` (upsert/delete cells for a month)
  - Worker (self): `GET /api/schedules/mine?month=YYYY-MM`
- **Attendance:**
  - Shop Time Clock & Worker Self-Service: `GET /api/attendance/kiosk` (active workers excluding caller + today/open shop logs), `GET /api/attendance/mine?from=&to=` (read-only cross-shop logs), `POST /api/attendance/clock-in`, `POST /api/attendance/clock-out` (both accept optional `user_id` for one-tap shop-phone kiosk clock-in/out)
  - Manager+: `GET /api/attendance?from=&to=&user_id=`, `POST /api/attendance`, `PUT /api/attendance/:id`, `DELETE /api/attendance/:id` (soft-delete)
- **Adjustments & Payslips:**
  - Manager+: `GET/POST/DELETE /api/payroll/adjustments`, `POST /api/payroll/payslips/preview` (live computation before saving), `GET/POST /api/payroll/payslips`, `PATCH /api/payroll/payslips/:id/status` (`finalized` / `paid` + `post_to_expenses`), `DELETE /api/payroll/payslips/:id` (soft-delete draft)
  - Worker (self): `GET /api/payroll/payslips/mine` (returns only `finalized` & `paid` payslips with period range and `daily_breakdown`)
- **Frontend Routes:**
  - Manager+ (`Workforce`): `/schedules`, `/attendance`, `/payroll`
  - All Roles / Worker (`My Work`): `/time-clock` (shop-phone one-tap worker Clock In / Clock Out), `/my-schedule`, `/my-attendance`, `/my-payslips` (read-only)

---

## Edge Cases & Guardrails
- **Overlap warning:** Generating a payslip whose `[period_start, period_end]` overlaps an existing non-deleted `finalized`/`paid` payslip for the same `(shop_id, user_id)` returns a clear warning list in preview (and requires `allow_overlap: true` to force).
- **Zero services tagged with `fold_count`:** Payroll preview shows a helpful info banner: *"No services have a fold count configured yet — edit Services to enable automatic fold commissions."*
- **Cross-midnight shifts:** `work_date` is anchored to `time_in`'s local shop date; duration calculation uses full UTC timestamps so overnight shifts compute hours accurately.

---

## Chunk Breakdown

- **Chunk `15` — Workforce Schema, Service Fold Count & Pay Profiles:**
  - `backend/config/schema/v2Workforce.js`, `services.fold_count` in `servicesController.js` + `Services.jsx`, `worker_pay_profiles` CRUD API + UI tab.
- **Chunk `16` — Monthly Duty Schedule:**
  - Schedule API (`/api/schedules`, `/api/schedules/mine`), Manager monthly calendar grid (`/schedules`), Worker read-only `/my-schedule`.
- **Chunk `17` — Flexible Time In/Out & Attendance:**
  - Attendance API (worker clock-in/out + manager encode/edit + live daily fold-split preview), Worker `/my-attendance`, Manager `/attendance`.
- **Chunk `18` — Payroll Schema, Engine, Adjustments & Payslips API:**
  - `backend/config/schema/v2Payroll.js` (`payslips`, `payroll_adjustments`), pure `backend/utils/payrollCalc.js` (+ comprehensive `node --test` & `fast-check` tests), `payroll_adjustments` CRUD, `payslips` preview/create/finalize/pay + transactional one-click Post to Expenses.
- **Chunk `19` — Payroll & Worker Payslips UI:**
  - Manager `/payroll` workspace (period selector, live breakdown preview, CA selector, finalize/pay + Post to Expenses checkbox, printable payslip view) and Worker `/my-payslips` view.
