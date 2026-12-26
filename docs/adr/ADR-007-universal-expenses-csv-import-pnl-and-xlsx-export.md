# ADR-007: Universal Expenses, CSV Import, Consolidated P&L & XLSX Export

- **Status:** Implemented (with post-ADR refinements)
- **Date:** 2026-12-12
- **Chunks:** `10`, `11`, `12`, `13`, `14`
- **Depends on:** [ADR-001](ADR-001-database-branching-and-zero-data-loss-migrations.md), [ADR-002](ADR-002-soft-deletes-and-trash-recovery.md), [ADR-003](ADR-003-granular-manager-permissions.md)

> **Implementation Notes (v2 Shipped):** `GET /api/expenses` also supports opt-in server-side pagination (`paginated=true`, default 20/page) returning `{ items, total, limit, offset, summary }` with full-dataset SQL aggregates for `/expenses`, while preserving plain-array responses for legacy callers.

---

## Context

TuldokBenta currently tracks **sales only**. Operational expenses (rent, utilities, consumables, repairs, government fees, salaries) are maintained separately in Google Sheets using a 5-column ledger:

```csv
Timestamp,Date of Expense,Type of Expense,Amount,Notes
```

Inspection of Spincredible's live historical export (~220+ rows across Dec 2024 – Aug 2026) surfaced **five real-world data realities** that the design must handle cleanly:
1. **Shop-agnostic categories:** The sample laundry shop uses 11 categories (`Salary`, `Rent`, `Electricity`, `Water`, `Gas`, `Detergent/fabcon`, `Fab cologne`, `Plastics`, `Garbage`, `Government Fees`, `Miscellaneous`), but TuldokBenta is multi-shop and must support any business type without hardcoding laundry categories.
2. **Date typos in manual sheets:** Real rows include `4/24/0025` (with Timestamp `4/24/2025`) and `5/8/2015` (with Timestamp `5/9/2025`). Blindly importing them would corrupt historical yearly reports.
3. **Negative reversal / adjustment rows:** Real rows include `-7398.5` (*"For balancing"*), `-450` (*"Wrong encoding"*), `-2500` (*"Reversal of gas wrong amount"*), and `-3965` / `-5620.6` (*"double posting"*). Rejecting negative rows outright would break reconciliation with the source sheet.
4. **Multi-line quoted notes:** Rows such as `"Montjly\nMaintenance BIR"` and `"5 packs of\nPlaatics "` contain embedded newlines inside CSV quotes — naive `split("\n")` parsing will corrupt rows.
5. **Re-import duplicates:** Users migrating historical sheets or periodically uploading exports need duplicate protection so uploading the same file twice does not double-count expenses.

---

## Decision

### 1. Universal Expense Schema (`backend/config/schema/v2Expenses.js`)

```sql
-- Per-shop customizable expense categories (mirrors payment_methods design)
CREATE TABLE IF NOT EXISTS expense_categories (
  id SERIAL PRIMARY KEY,
  shop_id INT NOT NULL REFERENCES shops(id),
  code VARCHAR(60) NOT NULL,
  name VARCHAR(100) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  deleted_by INT NULL REFERENCES users(id),
  delete_reason VARCHAR(255) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS expense_categories_shop_code_active_unique
  ON expense_categories (shop_id, code)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_expense_categories_shop_deleted
  ON expense_categories (shop_id, deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

-- Universal expense ledger
CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  shop_id INT NOT NULL REFERENCES shops(id),
  expense_date DATE NOT NULL,
  recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  category_id INT NULL REFERENCES expense_categories(id),
  -- Denormalized label snapshot (same principle as closed_sales.paid_using):
  -- renaming or soft-deleting a category never breaks historical P&L reports.
  category_name VARCHAR(100) NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  notes TEXT NULL,
  is_adjustment BOOLEAN NOT NULL DEFAULT FALSE,
  source VARCHAR(20) NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'csv_import', 'payroll')),
  import_hash VARCHAR(64) NULL,
  created_by INT NULL REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  deleted_by INT NULL REFERENCES users(id),
  delete_reason VARCHAR(255) NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_shop_date
  ON expenses (shop_id, expense_date DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_shop_category_date
  ON expenses (shop_id, category_id, expense_date DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_shop_deleted
  ON expenses (shop_id, deleted_at DESC)
  WHERE deleted_at IS NOT NULL;
-- Duplicate CSV import guard (scoped per shop, active rows only)
CREATE UNIQUE INDEX IF NOT EXISTS expenses_shop_import_hash_active_unique
  ON expenses (shop_id, import_hash)
  WHERE import_hash IS NOT NULL AND deleted_at IS NULL;
```

- **No hardcoded laundry seed in `initDB.js`:** On first visit to `/expenses` (when a shop has 0 categories), the UI offers optional one-click starter templates (*General Business*, *Laundry Shop*, or *Custom / Start Blank*), and CSV import automatically creates missing categories on commit.
- **Amount rule:** Manual entries default to `amount > 0` unless the user checks **"Adjustment / Reversal"** (`is_adjustment = TRUE`), which permits negative amounts. Imported rows with `amount < 0` are automatically tagged `is_adjustment = TRUE`.

### 2. Expense CRUD API (Shop-Scoped)
Mounted under `/api/expenses` and `/api/expense-categories` behind `requireRealAuth, resolveShop`:
- `GET /api/expense-categories` — `requirePermission("expenses.manage")` or `requirePermission("reports.pnl")`
- `POST/PUT/DELETE/PUT :reorder /api/expense-categories` — `requirePermission("expenses.manage")` (soft delete + audit)
- `GET /api/expenses?from=YYYY-MM-DD&to=YYYY-MM-DD&category_id=&q=&source=` — `requirePermission("expenses.manage")` or `requirePermission("reports.pnl")` (filters `AND deleted_at IS NULL`)
- `POST /api/expenses`, `PUT /api/expenses/:id`, `DELETE /api/expenses/:id` (soft delete with optional `reason`) — `requirePermission("expenses.manage")`
- `POST /api/expenses/import/check` — Accepts array of computed `import_hash` strings, returns which hashes already exist in `expenses` for `req.shopId`.
- `POST /api/expenses/import` — Transactional bulk insert (`sql.transaction([...])`) of validated rows + auto-creation of new categories + single transactional `auditQuery` (`expense.bulk_import` with `{ count, total_amount, date_range, categories_created }`).

### 3. Two-Step RFC-4180 CSV Importer
- **Library:** Add **`papaparse`** to `webapp/tuldokbenta_web` (zero-dependency, RFC-4180 compliant, handles quoted multi-line notes cleanly).
- **Expected Header Mapping** (case-insensitive & whitespace-trimmed, with manual column-mapping fallback if headers vary):
  - `Timestamp` → `recorded_at` (optional; falls back to `NOW()` if blank)
  - `Date of Expense` → `expense_date` (required; parses `M/D/YYYY` and `YYYY-MM-DD`)
  - `Type of Expense` → `category_name` (required; normalized trimmed string, matched case-insensitively to existing `expense_categories`)
  - `Amount` → `amount` (required; strips commas/currency symbols)
  - `Notes` → `notes` (optional; preserves multi-line content)
- **Step 1 — Interactive Preview & Anomaly Fixer (Client-Side + `/import/check`):**
  - Pure utility `src/utils/expenseCsvParser.js` (unit-tested with Vitest using fixtures from real Spincredible anomalies!) classifies every parsed row:
    - **Date Anomaly (Yellow Warning):** Flagged if `expense_date.year < 2020` OR (`timestamp` is valid AND `Math.abs(expense_date.year - timestamp.year) > 1`) — e.g., catches `4/24/0025` and `5/8/2015`! Offers a one-click **"Fix to `<timestamp year>`"** button and inline date editor.
    - **Reversal / Adjustment (Blue Badge):** Flagged when `amount < 0`; checked by default with `is_adjustment = true` so totals match the Google Sheet, or user can uncheck rows to skip.
    - **Duplicate (Gray / Unchecked by default):** Deterministic SHA-256 `import_hash` computed from `(normalizedTimestamp, expenseDate, normalizedCategory, amount.toFixed(2), normalizedNotes, occurrenceIndexInFile)` checked against `POST /api/expenses/import/check`. Already-imported rows are visually marked and excluded by default.
    - **Blocking Error (Red):** Missing/unparseable date, blank category, or non-numeric amount — must be fixed inline or unchecked before committing.
  - Displays summary bar: `X rows ready · Y warnings · Z duplicates skipped · Net total: ₱... · New categories to create: [...]`.
- **Step 2 — Commit:** Sends only checked, valid rows to `POST /api/expenses/import` in a single atomic transaction (chunked in batches of ≤200 rows if a file is huge, or single batch for typical 200–500 row exports).

### 4. Consolidated Gross – Expense – Net P&L Screen (`/financial-report`)
Dedicated page `webapp/tuldokbenta_web/src/pages/FinancialReport.jsx` under `Reporting` nav group, guarded by `reports.pnl`:
- **Toolbar:** Same date presets (`Today`, `This Week`, `This Month`, `Last Month`, `This Year`, `Custom Range`), search/category filters, **Gross Basis Toggle**, and **Export XLSX** button.
- **User-Selectable Gross Sales Basis Toggle:**
  - **Cash Basis (`Collected`)** *(default)*: `Gross = Collected Sales (paid_at in range)`, `Net = Collected − Expenses`. Shows `Booked Sales` & `Outstanding` as reference KPIs.
  - **Accrual Basis (`Booked`)**: `Gross = Booked Sales (created_at in range)`, `Net = Booked − Expenses`. Shows `Collected Sales` as reference KPI.
  - Every KPI tile, chart legend, and exported Excel sheet explicitly prints the active basis (`Basis: Cash (Collected)` or `Basis: Accrual (Booked)`) so numbers are never misinterpreted.
- **Widgets & Breakdowns:**
  - 4 KPI tiles: **Gross Sales**, **Total Expenses**, **Net Profit / (Loss)** (green/red accent), **Net Margin %** (`Net / Gross × 100`, `—` when Gross = 0).
  - **Gross vs. Expense vs. Net Trend Chart** (`recharts` grouped bar + net line, switchable Daily / Weekly / Monthly / Yearly).
  - **Expense Breakdown by Category** table + horizontal bar/donut chart (`Category`, `Count`, `Total`, `% of Expenses`, `% of Gross`).
  - **Collapsible Detail Tables:** Sales in period & Expenses in period (with `Source` badge: Manual / CSV / Payroll).

### 5. XLSX Export (`exceljs`)
- **Library:** Add **`exceljs`** to `webapp/tuldokbenta_web` (client-side generation avoids memory spikes on small backend hosts, requires zero new backend endpoints, and uses the exact filtered dataset already on screen).
- **Shared Utility (`webapp/tuldokbenta_web/src/utils/exportXlsx.js`):**
  - Formats currency columns as `₱#,##0.00`, percentage columns as `0.0%`, dates cleanly, bold shaded header rows, frozen top row, and auto-fitted column widths.
  - **Sales Report Export (`/reporting`):**
    - File: `<shop-slug>-sales-report-<from>-to-<to>.xlsx`
    - Sheets: `Summary` (Collected, Booked, Outstanding, Payment Breakdown), `Services & Items`, `Booked Sales`, `Carried Over Sales`.
  - **Consolidated P&L Export (`/financial-report`):**
    - File: `<shop-slug>-pnl-<basis>-<from>-to-<to>.xlsx`
    - Sheets: `Executive Summary` (includes Shop Name, Date Range, Active Basis, Gross, Expenses, Net, Margin %), `Period Trend` (Gross / Expenses / Net per day/week/month), `Expenses by Category`, `Sales Detail`, `Expenses Detail`.

---

## Chunk Breakdown

- **Chunk `10` — Expenses Schema & CRUD API:**
  - `backend/config/schema/v2Expenses.js`, `backend/routes/expenses.js`, `backend/routes/expenseCategories.js`, controllers, new `ACTIONS` in `utils/audit.js`, and Trash integration in `trashController.js` (`expenses` & `expense_categories`).
- **Chunk `11` — Frontend Expenses & Categories Ledger (`/expenses`):**
  - Manage categories (with optional starter template picker), add/edit/soft-delete expenses (with Adjustment toggle for negative reversals), date/category/source filters, and summary totals.
- **Chunk `12` — 2-Step CSV Importer:**
  - Install `papaparse`, build pure `src/utils/expenseCsvParser.js` + Vitest tests covering real Spincredible anomalies (`0025`, `2015`, negative reversals, multi-line quoted notes, duplicates), `POST /api/expenses/import/check` & `POST /api/expenses/import`, and Import Modal UI.
- **Chunk `13` — Consolidated Gross–Expense–Net P&L Page (`/financial-report`):**
  - Pure `src/utils/pnlMetrics.js` (+ Vitest tests), `FinancialReport.jsx` with Cash/Accrual basis toggle, KPI tiles, Recharts Gross-vs-Expense-vs-Net chart, and category breakdown.
- **Chunk `14` — XLSX Export (`exceljs`):**
  - Install `exceljs`, build `src/utils/exportXlsx.js`, wire Export buttons into both `Reporting.jsx` and `FinancialReport.jsx`.
