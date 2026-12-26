# TuldokBenta v2 Refactoring — Architecture Decision Records (ADRs)

This directory is the **normative architectural blueprint** for TuldokBenta's v2 refactoring. It mirrors the discipline established in [MultiPOS Program Overview](../specs/multipos/00-overview.md): every change is designed for a live multi-shop production system on Neon Postgres (`backend/config/initDB.js`), with **zero data loss** and **small, session-sized implementation chunks** to prevent AI context drift and hallucinations.

> **How to use these ADRs in implementation sessions:**
> Never load all 7 ADRs into one coding session. Load **this `README.md` + `ADR-001` + the single ADR covering your current chunk**.

---

## ADR Index

| ADR | Title | Scope | Status |
|---|---|---|---|
| [ADR-001](ADR-001-database-branching-and-zero-data-loss-migrations.md) | Database Branching & Zero-Data-Loss Migrations | Neon branch workflow, `initDB.js` idempotency invariants, MultiPOS Ticket 12 pre-flight check | Implemented |
| [ADR-002](ADR-002-soft-deletes-and-trash-recovery.md) | Soft Deletes & Trash Recovery | `deleted_at`/`deleted_by`, partial unique index swaps, stock restock/re-deduct semantics, `/api/trash` & Recently Deleted UI | Implemented (Refined) |
| [ADR-003](ADR-003-granular-manager-permissions.md) | Granular Delegable Manager Permissions | `user_permissions`, frozen `PERMISSIONS` registry, JWT claim, `requirePermission`, shop-scoped delegated endpoints | Implemented |
| [ADR-004](ADR-004-workforce-scheduling-attendance-and-payroll.md) | Workforce Scheduling, Attendance & Payroll | Manager↔worker link, generic commissions + item commissions, pay profiles, multi-shop duty schedule, Shop Time Clock allowlist, attendance, arbitrary-range payslips, CA deductions & Post-to-Expenses | Implemented (Refined) |
| [ADR-005](ADR-005-worker-daily-overview-eod.md) | Worker Daily Overview (End-of-Day View) | Single-date EOD overview under **My Work** aligned with Reporting components & collapsible sections | Implemented (Refined) |
| [ADR-006](ADR-006-per-shop-offline-mode-and-sync.md) | Per-Shop Offline Mode & Auto-Sync | Retire Spincredible seed, auto-sync `localStorage`, DB-backed `shops.offline_config` | Implemented |
| [ADR-007](ADR-007-universal-expenses-csv-import-pnl-and-xlsx-export.md) | Universal Expenses, CSV Import, P&L & XLSX Export | Per-shop `expense_categories` & `expenses`, server-side ledger pagination, 2-step RFC-4180 CSV importer, `/financial-report` (Cash/Accrual toggle), `exceljs` XLSX export | Implemented (Refined) |

Supporting operational guide:
- [Runbook: Neon Database Branching, Localhost Isolation & Production Cutover](../runbooks/neon-branching-and-prod-cutover.md)

---

## Unified v2 Data Model Overview

Existing production tables (9): `shops`, `open_sales`, `closed_sales`, `inventory`, `services`, `payment_methods`, `users`, `user_shops`, `audit_log`.
New v2 tables (12): `user_permissions`, `expense_categories`, `expenses`, `worker_pay_profiles`, `duty_schedules`, `attendance_logs`, `payslips`, `payroll_adjustments`, `commission_types`, `service_commissions`, `worker_commission_rates`, `kiosk_clock_in_workers`.

```mermaid
erDiagram
    shops ||--o{ open_sales : owns
    shops ||--o{ closed_sales : owns
    shops ||--o{ inventory : owns
    shops ||--o{ services : owns
    shops ||--o{ payment_methods : owns
    shops ||--o{ user_shops : assigns
    shops ||--o{ expense_categories : defines
    shops ||--o{ expenses : incurs
    shops ||--o{ worker_pay_profiles : configures
    shops ||--o{ duty_schedules : schedules
    shops ||--o{ attendance_logs : tracks
    shops ||--o{ payslips : issues
    shops ||--o{ payroll_adjustments : tracks
    shops ||--o{ commission_types : defines
    shops ||--o{ service_commissions : configures
    shops ||--o{ worker_commission_rates : sets

    users ||--o{ user_shops : assigned_to
    users ||--o{ user_permissions : granted
    users ||--o{ users : manages
    users ||--o{ worker_pay_profiles : has
    users ||--o{ duty_schedules : scheduled_on
    users ||--o{ attendance_logs : clocks
    users ||--o{ payslips : receives
    users ||--o{ payroll_adjustments : owes_or_earns
    users ||--o{ worker_commission_rates : earns
    users ||--o{ kiosk_clock_in_workers : kiosk_allows
    users ||--o{ kiosk_clock_in_workers : allowed_on_kiosk

    services ||--o{ service_commissions : triggers
    commission_types ||--o{ service_commissions : mapped_by
    commission_types ||--o{ worker_commission_rates : rated_by

    expense_categories ||--o{ expenses : categorizes
    payslips ||--o{ payroll_adjustments : settles
    expenses ||--o| payslips : linked_salary_expense
```

---

## Updated Normative Permission Matrix

This table extends [MultiPOS Permission Matrix](../specs/multipos/00-overview.md#permission-matrix).
- `✓` = Granted by base role.
- `⚙` = **Delegable capability** (`user_permissions`) — off by default for `manager`, toggleable per manager by `super_admin` (strictly scoped to the manager's assigned shops via `resolveShop`).
- `✓*` = Default-on for `manager`, revocable/overridable if needed; always allowed for `super_admin`.

| Capability | Permission Key | `worker` | `manager` | `super_admin` |
|---|---|:--:|:--:|:--:|
| Till: read catalog, payment methods, open sales, create/edit/pay/soft-delete open sales | *(base)* | ✓ | ✓ | ✓ |
| Closed sales: view, reprint, edit details, revert | *(base)* | ✓ | ✓ | ✓ |
| Closed sales: **soft-delete** (with restock option) | *(role: manager+)* | — | ✓ | ✓ |
| Worker Daily Overview (`/daily-overview` under **My Work** — single-date EOD view) | *(base)* | ✓ | ✓ | ✓ |
| Worker self-service: My Schedule, My Attendance, My Payslips *(Time Clock requires `kiosk_clock_in_workers` allowlist)* | *(base)* | ✓ | ✓ | ✓ |
| Manage Inventory, Services (incl. `fold_count`), Payment Methods, Shop & Offline Settings | *(role: manager+)* | — | ✓ | ✓ |
| Sales Reporting (`/reporting`) & Sales XLSX export | *(role: manager+)* | — | ✓ | ✓ |
| Manage Shop Workforce: schedules, attendance, pay profiles, payslips | *(role: manager+)* | — | ✓ | ✓ |
| View Recently Deleted / Trash (assigned shops) | `trash.view` | — | ✓* | ✓ |
| Restore Soft-Deleted items from Trash (assigned shops) | `trash.restore` | — | ⚙ | ✓ |
| Manage Expenses, Categories & CSV Import (assigned shops) | `expenses.manage` | — | ✓* | ✓ |
| Consolidated Gross–Expense–Net P&L & P&L XLSX Export | `reports.pnl` | — | ✓* | ✓ |
| View Shop-Scoped Audit Log (`GET /api/audit`) | `audit.view` | — | ⚙ | ✓ |
| Correct `created_at` / `paid_at` on sales (assigned shops) | `sales.correct_dates` | — | ⚙ | ✓ |
| Manage Worker accounts & Shop Time Clock allowlists in own shops (create/edit/deactivate/reset pw/kiosk access) | `workers.manage` | — | ⚙ | ✓ |
| Cross-shop Admin Console: Shops, Managers/Super Admins, Global Audit (`/api/admin/*`) | *(role: super_admin)* | — | — | ✓ |

> **Security Invariant:** No manager-accessible route may ever mount under `/api/admin/*`. Every delegated manager route mounts behind `requireRealAuth, resolveShop, requirePermission(...)` so shop scope is derived exclusively from `X-Shop-Id` verified against `req.user.shops`.

---

## Chunked Implementation Roadmap

Each chunk is sized to **1 focused working session** with clear inputs, outputs, and verification gates.

```mermaid
graph TD
  C00[00 Neon Branch + Ticket 12] --> C01[01 Soft-Delete Schema]
  C01 --> C02[02 Soft-Delete Controllers]
  C02 --> C03[03 Trash API]
  C03 --> C04[04 Trash UI + Closed Sale Delete]

  C01 --> C05[05 Permissions Schema + Middleware]
  C05 --> C06[06 Delegated Shop-Scoped Routes]
  C06 --> C07[07 Permissions Admin + Manager UI]

  C02 --> C08[08 Worker Daily Overview EOD]
  C01 --> C09[09 Per-Shop Offline Config + Auto-Sync]

  C01 --> C10[10 Expenses Schema + CRUD API]
  C05 --> C10
  C10 --> C11[11 Expenses & Categories UI]
  C11 --> C12[12 2-Step CSV Importer]
  C10 --> C13[13 Consolidated P&L Page]
  C13 --> C14[14 XLSX Export Utility]

  C01 --> C15[15 Workforce Schema + Pay Profiles]
  C05 --> C15
  C15 --> C16[16 Monthly Duty Schedule API & UI]
  C15 --> C17[17 Flexible Time In/Out API & UI]
  C10 --> C18[18 Payroll Engine + Payslips API]
  C17 --> C18
  C18 --> C19[19 Payroll & Worker Payslips UI]

  C04 --> C20[20 Staging Rehearsal & Prod Cutover]
  C07 --> C20
  C08 --> C20
  C09 --> C20
  C12 --> C20
  C14 --> C20
  C16 --> C20
  C19 --> C20
```

| Phase | Chunk | Scope | ADR | Depends On |
|---|:---:|---|---|---|
| **0 · Foundation** | `00` | Provision Neon `dev/v2-refactor`, configure localhost `.env`, verify/complete MultiPOS Ticket 12 (`LEGACY_UNAUTH` & CORS) | ADR-001 | — |
| **1 · Soft Deletes** | `01` | Additive `deleted_at`/`deleted_by`/`delete_reason` columns + partial unique index swaps in `initDB.js` | ADR-002 | `00` |
| | `02` | Statement-by-statement `deleted_at IS NULL` & soft-delete updates across `openSales`, `closedSales`, `inventory`, `services`, `paymentMethods` + full-snapshot audit | ADR-002 | `01` |
| | `03` | `GET /api/trash` & `POST /api/trash/:entityType/:id/restore` with stock & uniqueness conflict handling + tests | ADR-002 | `02` |
| | `04` | Frontend Recently Deleted (`/trash`) page + manager+ Closed Sale soft-delete modal with restock toggle | ADR-002 | `03` |
| **2 · Permissions** | `05` | `user_permissions` table, `backend/utils/permissions.js`, JWT `permissions` claim, `requirePermission`, `token_version` bump | ADR-003 | `01` |
| | `06` | Shop-scoped delegated endpoints (`GET /api/audit`, `PATCH /api/sales/:table/:id/dates`, `/api/team/workers`) + `PUT /api/admin/users/:id/permissions` | ADR-003 | `05` |
| | `07` | Super-admin permission toggle UI in `AdminUsers`, `navItems.js` + `RequireRole` permission support, Manager Audit & Team views | ADR-003 | `06` |
| **3 · EOD & Offline** | `08` | Worker Daily Overview (`/daily-overview`) locked to Today + Open Sales | ADR-005 | `02` |
| | `09` | `shops.offline_config` JSONB, remove `offlineCatalogSeed.js`, auto-sync on login/shop-switch/edits, Offline settings in `ShopSettings` | ADR-006 | `01` |
| **4 · Expenses & P&L** | `10` | `expense_categories` & `expenses` schema + shop-scoped CRUD API (soft-delete aware) | ADR-007 | `01`, `05` |
| | `11` | Frontend Expense Categories & Expenses Ledger (`/expenses`) | ADR-007 | `10` |
| | `12` | 2-Step RFC-4180 CSV Importer (`papaparse` preview, date-typo & reversal flags, `import_hash` dedupe, transactional bulk insert) | ADR-007 | `10`, `11` |
| | `13` | Consolidated Gross–Expense–Net P&L page (`/financial-report`) with Cash/Accrual toggle | ADR-007 | `10` |
| | `14` | Client-side XLSX export (`exceljs`) wired to both `/reporting` and `/financial-report` | ADR-007 | `13` |
| **5 · Workforce** | `15` | `users.manager_id`, `services.fold_count`, `worker_pay_profiles`, `duty_schedules`, `attendance_logs` schema + Pay Profile & Service fold-count CRUD | ADR-004 | `01`, `05` |
| | `16` | Monthly Duty Schedule API + Manager calendar grid + Worker `/my-schedule` view | ADR-004 | `15` |
| | `17` | Flexible Time In/Out API + Worker Clock In/Out widget + Manager Attendance editor with live daily fold-split preview | ADR-004 | `15` |
| **6 · Payroll** | `18` | Pure `backend/utils/payrollCalc.js` (with unit + `fast-check` property tests) + `payslips` & `payroll_adjustments` (CA/shortages) API + one-click Post to Expenses | ADR-004 | `10`, `17` |
| | `19` | Frontend Manager Payroll/Payslip generator + CA tracker + Worker `/my-payslips` view | ADR-004 | `18` |
| **7 · Cutover** | `20` | Fresh Neon `staging/v2-rehearsal` 2× boot verification, row-count audit, merge to `MultiPOS-upgrade` (auto-deploys Render backend + Vercel frontend) | ADR-001 | All |

---

## Post-Chunk-19 Refinements (Shipped on `feat/v2-refactor`)

The following refinements shipped after the initial Chunk `00`–`19` build and are included in the staging rehearsal & production cutover (`Chunk 20`):

- **Generic Per-Shop Commission Engine (`v2Commissions.js`):** Added `commission_types`, `service_commissions`, and `worker_commission_rates`, plus per-item sales commissions (`inventory.commission_enabled` / `commission_amount`) and `calc_mode` (`per_unit_rate` / `fixed_amount`). Boot 1 auto-seeds `fold` and `item_sales` per shop and backfills legacy fold data. Per-worker commission/fold overrides use **remainder pooling** (`resolveRowCommissionOverride` / `buildDailyCommissionPools`) so the unallocated pool splits evenly among the remaining non-overridden on-duty workers.
- **Workforce & Multi-Shop Scheduling:** Multi-shop Duty Schedule grid + monthly Sun–Sat calendar view with shared shop color coding; Attendance calendar/list views with cross-shop assignment and 60-minute default break; compact 7-column mobile calendar grids (`md:hidden`) with tap-to-open Day Modals across `AttendanceCalendar`, `ScheduleCalendar`, and `MySchedule`.
- **Per-Account Shop Time Clock Allowlist (`kiosk_clock_in_workers`):** Shop accounts only display **Time Clock** and may only clock in/out workers explicitly assigned via **Admin → Users** or **Team Workers → Time Clock Access**.
- **Soft-Delete & Trash Refinements:** Deleted sales immediately release their invoice number (retaining the original number in Trash metadata) and restore onto the shop's **next free** invoice number; Trash cards include an expandable details dropdown.
- **Configurable Low-Stock Alert Engine (`v2LowStock.js`):** Per-shop `low_stock_config` (frequency, default threshold, roles, smart early alert) and per-item `low_stock_notify` / `low_stock_threshold`, periodic popup notifier, and `?filter=low` filter.
- **Inventory & Sales UX:** Pack-based restock presets (`6`, `7`, `12`, `14`), out-of-stock blocking across catalog/edit picker/freebie selector, remaining stock counts in freebie dropdowns, multi-row freebie slot cap enforcement, BLE printer connect prompt (`PrintConnectPromptModal`) when printing while disconnected, and global action success/fail feedback modals.
- **Shop Creation Template Cloning:** `AddShopModal` / `makeCreateShop` can atomically clone `commission_types`, `inventory`, `services`, and `service_commissions` from an existing shop (with optional stock copy).
- **UI Redesign & Pagination:** Option A ("Clean Linen & Slate") boxy mobile-first redesign with shared UI primitives, reusable `<Select>` dropdown component (hybrid anchored popover + searchable upper-centered mobile card for `>= 8` options) migrated across all 41 selects, server-side pagination + SQL summary on `GET /api/expenses` (20/page), and client-side pagination across `PayslipsPanel` (15), `AdjustmentsPanel` (15), `MyPayslips` (10), `Attendance` list (20), `MyAttendance` (20), and `Inventory` (20).

---

## Cross-Cutting Technical Conventions

1. **Runtime & Modules:** Backend is Node.js ES Modules (`"type": "module"`, raw `@neondatabase/serverless` SQL, Express 4); Frontend is React 19 plain JSX (no TypeScript, no path aliases, Vite 7, Tailwind CSS 4, TanStack Query v5).
2. **Timezone Policy:** `backend/config/timezone.js` pins `process.env.TZ = "UTC"`. All `TIMESTAMP` columns store UTC; all business calendar dates (`expense_date`, `duty_date`, `work_date`, `period_start`, `period_end`) use PostgreSQL `DATE` (`YYYY-MM-DD`) so day boundaries never shift across timezones. When matching UTC `created_at` timestamps to a shop's calendar `work_date` (e.g., fold counts), convert using the shop's timezone (`shops.timezone`, defaulting to `'Asia/Manila'`).
3. **Audit Discipline:** Every new mutation adds frozen constants to `ACTIONS` in `backend/utils/audit.js`. Routine mutations use `recordAudit` (best-effort); privileged, financial-finalization, permission, and bulk-import mutations use `auditQuery` inside `sql.transaction([...])`.
4. **Testing:** Pure business math (`payrollCalc.js`, CSV anomaly detector, partial-unique conflict helpers, permission checks) must have unit + `fast-check` tests under `backend/utils/*.test.js` (`npm test`) and frontend logic tests under Vitest (`npm test`).
