# ADR-005: Worker Daily Overview (End-of-Day View)

- **Status:** Implemented (with post-ADR refinements)
- **Date:** 2026-12-12
- **Chunks:** `08`
- **Depends on:** [ADR-002](ADR-002-soft-deletes-and-trash-recovery.md) *(soft-delete filtered sales queries)*

> **Implementation Notes (v2 Shipped):** Navigation for `/daily-overview` was moved from `Sales` to **My Work**, and the layout was unified with the Reporting page components locked to a single date with collapsible sections.

---

## Context

Currently, `/reporting` is hidden from `worker` accounts (`roles: MANAGERS` in `navItems.js`) because it exposes full historical analytics, multi-month trends, and revenue charts. However, at the end of a shift, a worker closing the shop without a manager on site still needs to:
1. Count the cash drawer and verify **today's cash vs. GCash (and other payment methods)** collections.
2. Confirm how many **open (unpaid) sales** remain on the floor/rack before locking up.
3. Sanity-check today's total services/loads processed.

---

## Decision

### 1. Dedicated Low-Cost `/daily-overview` Screen
Create a lightweight page `webapp/tuldokbenta_web/src/pages/DailyOverview.jsx` accessible to **`worker`, `manager`, and `super_admin`** under the `Sales` nav group (`navItems.js`, label `"Daily Overview"`).

### 2. Strict Scope & UI Contents
- **Date range locked to Today:** Hard-pinned to `presetRange("today")` (no date range picker, no preset selector, no historical lookback).
- **Zero heavy visualizations or financial data:** No Recharts trend/volume graphs, no Expenses, no Net Profit/P&L.
- **Four focused sections:**
  1. **Today's Collected (Cash Drawer Verification):** Total collected today + per-payment-method breakdown (e.g., Cash total & count, GCash total & count) reusing `PaymentBreakdownChart` or a compact payment summary table.
  2. **Today's Booked Summary:** Count & total of sales opened today (split into Paid Today vs. Still Unpaid).
  3. **All Currently Open (Unpaid) Sales:** Count & total of all open sales currently in the shop (including earlier days still waiting for pickup/payment), with a compact searchable invoice list (`invoice_number`, `customer_name`, age, total) so the closing worker can cross-check physical laundry bags/tickets.
  4. **Today's Services & Folds Tally:** Compact list of services sold today (reusing `BreakdownPanel` with `analytics.lines.services`) plus today's total fold count once `services.fold_count` (ADR-004) is active.

### 3. Data Fetching & Performance Posture
- Reuses existing hooks with **zero new backend endpoints required**:
  - `useClosedSalesWindow(today, today)` → `GET /api/closed-sales?paidlow=<todayStart>&createdhigh=<todayEnd>` (fetches only today's closed rows, typically 10–60 rows).
  - `useOpenSales()` → `GET /api/open-sales` (already cached/loaded by the till).
  - `useReportAnalytics({ windowSales, openSales, from: today, to: today, granularity: "daily" })`.
- Automatically excludes soft-deleted sales once Chunk `02` (ADR-002) is in place.

### 4. Security & Future Tightening Note
As documented in [MultiPOS Overview](../specs/multipos/00-overview.md#permission-matrix), workers currently retain `GET /api/closed-sales` access so they can view/reprint/edit closed sales on `/closed-sales`. Therefore, `/daily-overview` widens **no** API access.
- *Future option (out of scope for v2):* If historical `GET /api/closed-sales` is ever restricted for workers (e.g., capped to the last 24–48 hours), `/daily-overview` can be backed by a tiny server-side `GET /api/daily-overview` summary endpoint without changing the UI layout.

---

## Chunk Breakdown

- **Chunk `08` — Worker Daily Overview (`/daily-overview`):**
  - Create `webapp/tuldokbenta_web/src/pages/DailyOverview.jsx` reusing `StatTile`, `BreakdownPanel`, `useClosedSalesWindow`, `useOpenSales`, and `useReportAnalytics`.
  - Register `/daily-overview` in `navItems.js` (under `Sales`, `roles: ALL`) and `App.jsx`.
  - Add Vitest render/calculation tests verifying today-only locking and open-sales display.
