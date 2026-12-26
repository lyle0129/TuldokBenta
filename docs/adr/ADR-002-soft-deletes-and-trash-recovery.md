# ADR-002: Soft Deletes & Trash Recovery

- **Status:** Implemented (with post-ADR refinements)
- **Date:** 2026-12-12
- **Chunks:** `01`, `02`, `03`, `04`
- **Depends on:** [ADR-001](ADR-001-database-branching-and-zero-data-loss-migrations.md)

> **Implementation Notes (v2 Shipped):** Soft-deleted open and closed sales immediately **release** their invoice number for reuse while retaining the original number as memory in Trash metadata; restoring a sale allocates the shop's **next free** invoice number. Recently Deleted cards (`/trash`) also include an expandable dropdown displaying full line items and metadata.

---

## Context

Today, TuldokBenta permanently removes records (`DELETE FROM ...`) across 5 tenant tables:
- `open_sales` (`DELETE /api/open-sales/:id`, accessible to all roles; restocks inventory)
- `closed_sales` (`DELETE /api/closed-sales/:id`, exposed on API to all roles without restocking; hidden in UI)
- `inventory` (`DELETE /api/inventory/:id`, manager+)
- `services` (`DELETE /api/services/:id`, manager+)
- `payment_methods` (`DELETE /api/payment-methods/:id`, manager+)

Meanwhile, `shops` and `users` already use `is_active = FALSE` deactivation as their primary removal path, and `audit_log` is append-only.

### Why Soft Deletes Complement (Not Replace) Audit Logs
1. **Audit logs are forensic, not recoverable.** `audit_log` answers *"who did what when"*, and `openSalesController` currently logs only `saleSummary` (invoice number, line count, total — **not** the full `items` array). Restoring a mistakenly deleted sale or catalog item from `audit_log.changes` is error-prone and loses original IDs/timestamps.
2. **Operational backtracking.** A dedicated **Recently Deleted (Trash)** view lets managers and super admins quickly inspect recent deletions in one place without sifting through every login and edit event in the audit log, and restore mistakes with one click.
3. **Production safety.** On a live system with real client data, never physically erasing transactional rows prevents irreversible human mistakes.

---

## Decision

### 1. Soft-Delete Columns (Additive DDL)
Create `backend/config/schema/v2SoftDeletes.js` (called from `initDB()`):

```sql
-- Shop timezone (shared prerequisite for calendar-day logic in ADR-004, ADR-005, ADR-007)
ALTER TABLE shops ADD COLUMN IF NOT EXISTS timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Manila';

-- Applied to each of: open_sales, closed_sales, inventory, services, payment_methods
-- (New v2 tables — expenses, expense_categories, attendance_logs, payslips, payroll_adjustments —
--  include these same columns from day one in their CREATE TABLE definitions.)
ALTER TABLE <table> ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP NULL;
ALTER TABLE <table> ADD COLUMN IF NOT EXISTS deleted_by INT NULL REFERENCES users(id);
ALTER TABLE <table> ADD COLUMN IF NOT EXISTS delete_reason VARCHAR(255) NULL;

-- Tracks whether soft-deleting a closed sale restocked inventory, so Restore knows whether to re-deduct.
ALTER TABLE closed_sales ADD COLUMN IF NOT EXISTS restocked_on_delete BOOLEAN NOT NULL DEFAULT FALSE;
```

- `shops` and `users` keep their existing `is_active` deactivation flow (no `deleted_at` needed; `DELETE /api/admin/users/:id` remains guarded for never-acted accounts).
- `audit_log` is immutable/append-only and is never soft-deleted.

### 2. Critical PostgreSQL Constraint Swap: Partial Unique Indexes
Currently, all 5 tenant tables have composite `UNIQUE (shop_id, <col>)` constraints. **If left unchanged**, soft-deleting an inventory item named `"Bleach"` would permanently block creating a new `"Bleach"` item in the same shop!

Per ADR-001 Rule #3, create the **partial unique index FIRST**, then drop the old constraint:

| Table | Old Constraint (Drop After) | New Partial Unique Index (`WHERE deleted_at IS NULL`) |
|---|---|---|
| `inventory` | `inventory_shop_item_unique` | `CREATE UNIQUE INDEX IF NOT EXISTS inventory_shop_item_active_unique ON inventory (shop_id, item_name) WHERE deleted_at IS NULL` |
| `services` | `services_shop_name_unique` | `CREATE UNIQUE INDEX IF NOT EXISTS services_shop_name_active_unique ON services (shop_id, service_name) WHERE deleted_at IS NULL` |
| `payment_methods` | `payment_methods_shop_code_unique` | `CREATE UNIQUE INDEX IF NOT EXISTS payment_methods_shop_code_active_unique ON payment_methods (shop_id, code) WHERE deleted_at IS NULL` |
| `open_sales` | `open_sales_shop_invoice_unique` | `CREATE UNIQUE INDEX IF NOT EXISTS open_sales_shop_invoice_active_unique ON open_sales (shop_id, invoice_number) WHERE deleted_at IS NULL` |
| `closed_sales` | `closed_sales_shop_invoice_unique` | `CREATE UNIQUE INDEX IF NOT EXISTS closed_sales_shop_invoice_active_unique ON closed_sales (shop_id, invoice_number) WHERE deleted_at IS NULL` |

Also add partial indexes to keep Trash queries fast:
```sql
CREATE INDEX IF NOT EXISTS idx_<table>_shop_deleted
  ON <table> (shop_id, deleted_at DESC)
  WHERE deleted_at IS NOT NULL;
```

### 3. Invoice Numbering Behavior (Free Deleted Numbers, Re-Number on Restore)
`backend/utils/invoiceNumber.js` (`allocateInvoice` and `isInvoiceTaken`) computes `MAX(invoice_seq)` across `open_sales` and `closed_sales`.
- **Rule (updated per owner request):** `allocateInvoice` and `isInvoiceTaken` filter `AND deleted_at IS NULL` so soft-deleted invoice numbers are freed for reuse by active sales in that shop.
- **Trash memory & restore:** Soft-deleted rows keep their original `invoice_number` in Recently Deleted for history. Restoring an `open_sales` or `closed_sales` row calls `allocateInvoice(sql, req.shopId)` to assign the shop's next free invoice number (updating `invoice_number` and `invoice_seq`, and recording `previous_invoice_number` alongside the new `invoice_number` in `audit_log`).
- Partial unique indexes (`WHERE deleted_at IS NULL`) allow a soft-deleted row to retain `"INV-0000026"` in Trash while a new active sale uses `"INV-0000026"`.

### 4. Query Filtering Discipline (`AND deleted_at IS NULL`)
Every existing read, update, pay, revert, reorder, restock, and uniqueness-check query across these controllers MUST filter `AND deleted_at IS NULL`:
- `backend/controllers/openSalesController.js` (list, get-by-id, update, pay, revert-check, delete)
- `backend/controllers/closedSalesController.js` (list/window, update, delete)
- `backend/controllers/inventoryController.js` (list, create conflict, update, restock, reorder, delete, plus `applyStockAndSale` stock updates in `openSalesController.js`)
- `backend/controllers/servicesController.js` (list, create, update, reorder, delete)
- `backend/controllers/paymentMethodsController.js` (list, usage_count check on `closed_sales`, create, update, reorder, delete)
- `backend/controllers/adminSalesController.js` (`correctSaleDates`)

> **Edge case — `openSalesController` stock deduction against a soft-deleted inventory item:**
> `UPDATE inventory SET stock = stock + $delta WHERE shop_id = $shopId AND item_name = $name AND deleted_at IS NULL` — if an item was soft-deleted while an open sale still referenced it, restocking on delete gracefully skips missing active rows (matching existing behavior) rather than resurrecting stock on a deleted row.

### 5. Stock & Role Semantics on Soft Delete and Restore

| Entity | Who Can Soft-Delete | Soft-Delete Side Effects | Restore Side Effects & Conflict Rules |
|---|---|---|---|
| `open_sales` | All roles (`worker`, `manager`, `super_admin`) | Restocks inventory atomically in `sql.transaction`; sets `deleted_at = NOW(), deleted_by = req.user.id, delete_reason`. Logs `sale.delete` with **full `items` snapshot**. | Allocates the shop's next free `invoice_number` (`invoice_seq`) via `allocateInvoice` (keeping `previous_invoice_number` in audit); **re-deducts** inventory atomically (`inventory_stock_non_negative` rejects with 409 + shortage details if stock is insufficient); clears `deleted_at/by/reason`; logs `sale.restore`. |
| `closed_sales` | **`manager`, `super_admin` only** *(tightened from all roles)* | Accepts `{ restock?: boolean, reason?: string }` (default `restock: false`). If `restock === true`, restocks inventory atomically and sets `restocked_on_delete = TRUE`. Sets `deleted_at/by/reason`. Logs `sale.delete` with full `items` snapshot. | Allocates the shop's next free `invoice_number` (`invoice_seq`) via `allocateInvoice` (keeping `previous_invoice_number` in audit). If `restocked_on_delete === true`, **re-deducts** inventory atomically (409 on shortage). Clears `deleted_at/by/reason` & `restocked_on_delete = FALSE`. Logs `sale.restore`. |
| `inventory` | `manager`, `super_admin` | Sets `deleted_at/by/reason`. Logs `inventory.delete`. | Checks `UNIQUE (shop_id, item_name) WHERE deleted_at IS NULL` (409 if an active item already uses that name). Clears `deleted_at/by/reason`. Logs `inventory.restore`. |
| `services` | `manager`, `super_admin` | Sets `deleted_at/by/reason`. Logs `service.delete`. | Checks active `service_name` conflict (409). Clears `deleted_at/by/reason`. Logs `service.restore`. |
| `payment_methods` | `manager`, `super_admin` | Sets `deleted_at/by/reason`. Logs `payment_method.delete`. | Checks active `code` conflict (409). Clears `deleted_at/by/reason`. Logs `payment_method.restore`. |
| `expenses` / `expense_categories` | `expenses.manage` (manager+) | Sets `deleted_at/by/reason`. Logs `expense.delete` / `expense_category.delete`. | Clears `deleted_at/by/reason` (checking category code conflict if applicable). Logs `*.restore`. |

### 6. Audit Vocabulary Additions (`backend/utils/audit.js`)
Add frozen restore actions to `ACTIONS`:
- `sale.restore`
- `inventory.restore`
- `service.restore`
- `payment_method.restore`
- *(Phase 4 adds `expense.delete`, `expense.restore`, `expense_category.delete`, `expense_category.restore`.)*
Upgrade `sale.delete` audit `changes` payload to include the full `items` array alongside `invoice_number`, `total`, `customer_name`, `delete_reason`, and `restocked_on_delete`.

### 7. Trash API & Frontend UI
Mounted under shop-scoped `/api/trash` with `requireRealAuth, resolveShop`:
- `GET /api/trash` — Guarded by `requirePermission("trash.view")` (default-on for `manager`, always on for `super_admin`).
  - Query params: `type` (`all` | `open_sales` | `closed_sales` | `inventory` | `services` | `payment_methods` | `expenses`), `limit` (default 50, max 100), `offset`.
  - Returns normalized items `{ entity_type, id, label, summary, deleted_at, deleted_by_username, delete_reason, metadata }` sorted by `deleted_at DESC`.
- `POST /api/trash/:entityType/:id/restore` — Guarded by `requirePermission("trash.restore")` (opt-in delegable for `manager`, always on for `super_admin`).
  - Validates `entityType` against a strict allowlist (never interpolated dynamically into SQL without allowlist switch).
  - Runs conflict checks + stock re-deduction + `UPDATE ... SET deleted_at = NULL` + transactional `auditQuery` (`*.restore`).
- **Retention:** Soft-deleted rows are kept indefinitely by default (zero accidental data loss). Hard-purge is explicitly out of scope for v2.
- **Frontend:**
  - New `/trash` ("Recently Deleted") page under the `Manage` nav group (gated by `trash.view`).
  - Tabs/filter pills by entity type, deleted-by/timestamp/reason badges, and a **Restore** button (shown/enabled only when user has `trash.restore`, with a confirmation dialog explaining stock re-deduction for sales).
  - Add manager+ **Delete** button on `ClosedSales` (`ListClosedSales.jsx`) opening a modal with an optional `Reason` text field and a checkbox **"Return items to inventory stock"** (`restock`).
  - Add optional `Reason` input to `DeleteSaleModal.jsx` (Open Sales).

---

## Chunk Breakdown

- **Chunk `01` — Soft-Delete Schema (`backend/config/schema/v2SoftDeletes.js`):**
  - Add `shops.timezone`, `deleted_at`, `deleted_by`, `delete_reason`, `closed_sales.restocked_on_delete`, partial unique indexes (before dropping old constraints), and partial `deleted_at` indexes.
  - Verify 2× boot idempotency on `dev/v2-refactor` and confirm `pg_indexes` / `pg_constraint`.
- **Chunk `02` — Soft-Delete Controllers & Audit Pass:**
  - Update all 5 existing controllers (`openSales`, `closedSales`, `inventory`, `services`, `paymentMethods`) + `adminSalesController` to soft-delete and filter `AND deleted_at IS NULL`.
  - Restrict `DELETE /api/closed-sales/:id` to `requireRole("manager", "super_admin")` with `restock` flag.
  - Confirm `allocateInvoice` still scans all rows (unit test in `invoiceNumber.test.js`).
- **Chunk `03` — Trash API (`backend/routes/trash.js`, `backend/controllers/trashController.js`):**
  - Implement `GET /api/trash` and `POST /api/trash/:entityType/:id/restore` with transactional restore, conflict 409s, stock re-deduction, and `*.restore` audit events.
- **Chunk `04` — Frontend Trash UI & Closed Sales Soft Delete:**
  - Build `/trash` page + hook (`useTrash.js`), add Closed Sales manager+ delete modal with restock toggle, add optional delete reason to Open Sales delete modal, invalidate queries cleanly on delete/restore.
