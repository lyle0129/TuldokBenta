# Runbook: Neon Database Branching, Localhost Isolation & Production Cutover

This runbook governs how TuldokBenta v2 refactoring is developed, tested, and merged safely against a **live production database with real client data**.

> **Golden Rule:** Your local machine must **never** hold the production `DATABASE_URL`. All local development and testing runs against a copy-on-write **Neon database branch** paired with an isolated **Git feature branch**.

### Branch & Deployment Mapping

| Layer | Branch | Role |
|---|---|---|
| **Git feature branch** | `feat/v2-refactor` (`origin/feat/v2-refactor`) | v2 development branch (57 commits ahead of `MultiPOS-upgrade`) |
| **Git deployment branch** | `MultiPOS-upgrade` (`origin/MultiPOS-upgrade`) | **Both Render (backend) and Vercel (frontend) auto-deploy from `MultiPOS-upgrade`** — *do NOT merge into Git `main`* |
| **Neon PROD DB branch** | `main` | Live production database connected to Render backend (active client traffic) |
| **Neon local dev DB branch** | `dev/v2-refactor` | Isolated copy-on-write dev database used during refactoring |
| **Neon staging DB branch** | `staging/v2-rehearsal` | Fresh copy-on-write snapshot from Neon `main`, tested via localhost backend + frontend (zero impact on live PROD activity) |

---

## 1. Create the Isolated Neon Dev Branch

Neon branches use copy-on-write storage: creating a branch from production takes seconds, gives you real table shapes and client records for realistic migration testing, and isolates every write so `main` (production) is completely unaffected.

### Option A — Neon Web Console (Recommended)
1. Sign in to [Neon Console](https://console.neon.tech) and open your **TuldokBenta** project.
2. Go to **Branches** → click **Create Branch**.
3. Configure the branch:
   - **Branch name:** `dev/v2-refactor`
   - **Parent branch:** `main` *(your live production branch)*
   - **Include data up to:** **Current point in time** *(snapshots current schema + live rows)*
   - **Compute endpoint:** Enabled *(default auto-suspend is fine for local dev)*
4. Click **Create new branch**.
5. Open `dev/v2-refactor` → click **Connect** → copy the **Connection String** (use the same pooled/direct format `@neondatabase/serverless` already expects, with `?sslmode=require`).

### Option B — Neon CLI (if installed)
```powershell
neonctl branches create --name dev/v2-refactor --parent main
neonctl connection-string dev/v2-refactor
```

### Mandatory Safety Check
Compare the endpoint hostname in the copied URL (`ep-<branch-id>-pooler...neon.tech`) against your hosting provider's production `DATABASE_URL`. They **must have different endpoint IDs**.

---

## 2. Configure Localhost & Git Branches

1. **Create the feature integration branch in Git:**
   ```powershell
   git checkout MultiPOS-upgrade
   git pull origin MultiPOS-upgrade
   git checkout -b feat/v2-refactor
   ```
   For each implementation chunk (see [ADR README](../adr/README.md#chunked-implementation-roadmap)), optionally branch off `feat/v2-refactor` (e.g. `feat/v2-chunk-01-soft-delete-schema`) and merge back into `feat/v2-refactor` after tests pass.

2. **Point `backend/.env` to `dev/v2-refactor`:**
   Open `backend/.env` (gitignored) and set the current variables enforced by `backend/config/env.js`:
   ```env
   # Required
   DATABASE_URL=postgresql://<user>:<pass>@<dev-v2-refactor-endpoint>.neon.tech/<db>?sslmode=require
   JWT_ACCESS_SECRET=<local-dev-secret-at-least-32-chars>
   JWT_REFRESH_SECRET=<different-local-dev-secret-at-least-32-chars>

   # Optional
   PORT=5001
   NODE_ENV=development
   CORS_ORIGIN=http://localhost:5173
   ```
   - `LEGACY_UNAUTH` was permanently removed in Ticket 12 / Chunk `00` and is no longer read.
   - `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` must each be at least 32 characters and **different** values.
   - If `CORS_ORIGIN` is unset, `backend/config/env.js` defaults to `http://localhost:5173`, `https://pos-spincredible.vercel.app`, and `https://multipos-orpin.vercel.app`. On production, confirm your live frontend URL is included (or set `CORS_ORIGIN` explicitly as a comma-separated list).
   - Other optional env vars: `API_URL` (used by the production keep-alive cron), `AUDIT_RETENTION_DAYS` (unset by default = keep forever), and one-time bootstrap vars `SEED_SUPERADMIN_USERNAME` / `SEED_SUPERADMIN_PASSWORD` (only read when `users` is empty).
   - Never leave production `DATABASE_URL` commented inside `backend/.env`; keep production secrets only in your production host's environment panel.

3. **Confirm frontend points to localhost:**
   Open `webapp/tuldokbenta_web/.env` and verify:
   ```env
   VITE_API_URL=http://localhost:5001/api
   ```

4. **Boot check:**
   Start the backend (`cd backend; npm run dev`) and confirm `✅ Database initialized successfully` without modifying production.

### Resetting Your Dev Branch (Optional)
If test data gets messy mid-refactor, you can reset `dev/v2-refactor` cleanly to the latest production snapshot in Neon Console (**Branches → `dev/v2-refactor` → Reset from parent**) and restart the backend to re-run `initDB()`.

---

## 3. Pre-Cutover Production Rehearsal (Staging — Mandatory Before Merging to `MultiPOS-upgrade`)

Because production continues accepting real client sales on Neon `main` while `feat/v2-refactor` is developed, **never merge directly from `dev/v2-refactor` testing**. Rehearse against a brand-new copy-on-write snapshot of live production first — creating `staging/v2-rehearsal` has **zero impact** on live client traffic. Rehearsal runs via localhost backend + localhost frontend pointed at `staging/v2-rehearsal` (never the production Neon `main` database).

1. **Create a fresh Neon branch** named `staging/v2-rehearsal` branched from **current Neon `main`** (production).
2. **Capture baseline production row counts** in Neon SQL Editor on `staging/v2-rehearsal` *before* booting the new backend:
   ```sql
   SELECT 'shops' AS tbl, COUNT(*) FROM shops
   UNION ALL SELECT 'open_sales', COUNT(*) FROM open_sales
   UNION ALL SELECT 'closed_sales', COUNT(*) FROM closed_sales
   UNION ALL SELECT 'inventory', COUNT(*) FROM inventory
   UNION ALL SELECT 'services', COUNT(*) FROM services
   UNION ALL SELECT 'payment_methods', COUNT(*) FROM payment_methods
   UNION ALL SELECT 'users', COUNT(*) FROM users
   UNION ALL SELECT 'user_shops', COUNT(*) FROM user_shops
   UNION ALL SELECT 'audit_log', COUNT(*) FROM audit_log;
   ```
3. **Boot 1 (Migration test):** Point local `backend/.env` to `staging/v2-rehearsal` (double-check endpoint ID ≠ production!) and run `cd backend; npm start`.
   - Confirm all 8 additive schema modules run cleanly (`v2SoftDeletes`, `v2Permissions`, `v2OfflineConfig`, `v2Expenses`, `v2Workforce`, `v2Payroll`, `v2Commissions`, `v2LowStock`) and logs print `✅ Database initialized successfully` with zero errors.
4. **Boot 2 (Idempotency test):** Stop the server (`Ctrl+C`) and run `npm start` a second time.
   - Confirm clean startup with zero `duplicate_object`, `duplicate_table`, or constraint errors.
5. **Post-boot SQL verification (run on `staging/v2-rehearsal`):**
   - **Baseline row counts (must match Step 2 100%):** re-run the 9-table query above.
   - **Verify all 12 new v2 tables exist:**
     ```sql
     SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN (
         'user_permissions',
         'expense_categories',
         'expenses',
         'worker_pay_profiles',
         'duty_schedules',
         'attendance_logs',
         'payslips',
         'payroll_adjustments',
         'commission_types',
         'service_commissions',
         'worker_commission_rates',
         'kiosk_clock_in_workers'
       )
     ORDER BY table_name;
     ```
     Expect **12 rows**.
   - **Verify auto-seeded commission defaults & shop JSONB configs:**
     ```sql
     SELECT shop_id, code, name, calc_mode
     FROM commission_types
     ORDER BY shop_id, sort_order;

     SELECT id, name, timezone, offline_config, low_stock_config
     FROM shops
     ORDER BY id;
     ```
     Expect `fold` (`per_unit_rate`) and `item_sales` (`fixed_amount`) per shop, plus non-null `timezone`, `offline_config`, and `low_stock_config`.
   - **Verify constraints & indexes:**
     ```sql
     SELECT indexname, indexdef
     FROM pg_indexes
     WHERE schemaname = 'public'
       AND (indexname LIKE '%active_unique%' OR indexname LIKE 'idx_%')
     ORDER BY tablename, indexname;
     ```
6. **Run the Staging Smoke-Test Checklist** against `staging/v2-rehearsal`:
   Start the frontend (`cd webapp\tuldokbenta_web; npm run dev`) pointed at `http://localhost:5001/api`, and verify as `super_admin`, `manager`, and `worker` / shop phone:
   - **Auth & baseline parity:** Sign in as each role, switch active shops, confirm existing open sales, closed sales, inventory, services, payment methods, and historical Reporting totals match production.
   - **Till & Sales:** Confirm out-of-stock items are disabled (unpressable) across Catalog, Edit Sale picker, and Freebie selector; freebie dropdowns show remaining stock; multi-row freebie slot caps block over-claiming; global success/fail feedback modals fire on actions; tapping Print while disconnected opens `PrintConnectPromptModal` with the Connect & Print flow.
   - **Soft Deletes & Trash (`/trash`):** Soft-delete a test open/closed sale — confirm its invoice number is immediately freed for new sales; expand the Trash row dropdown to inspect line items/details; restore it and confirm it lands on the shop's **next free** invoice number.
   - **Inventory:** Test pack-based restock presets (`6`, `7`, `12`, `14`), per-item commission settings, `Low-Stock Alerts` modal, `Low Stock Only` filter (`?filter=low`), periodic low-stock popup, and pagination (20/page).
   - **Expenses & P&L:** Verify `/expenses` server-side pagination (20/page) with full-dataset KPI summary totals, CSV import deduplication, `/financial-report` Cash/Accrual P&L toggle, and XLSX export on both `/reporting` and `/financial-report`.
   - **Workforce & Payroll:** Test multi-shop Duty Schedule grid + monthly calendar view with shop color coding; Attendance calendar/list views (paginated 20/page) + 60-minute default break; compact 7-column mobile calendar grid + tap-to-open Day Modal on portrait phones across `/attendance`, `/schedules`, and `/my-schedule`; generic Commission Engine (`fold`, `item_sales`, custom types) across Payroll, Services, Inventory, Attendance, and Payslips; commission/fold override **remainder pooling** (overriding one worker splits the remaining daily pool evenly across the remaining non-overridden on-duty workers); Payroll & Adjustments (`2 gives` CA selection, paginated 15/page); worker views `/my-schedule`, `/my-attendance` (paginated 20/page), and `/my-payslips` (paginated 10/page).
   - **Shop Time Clock Allowlist:** Configure allowed workers for a shop worker account via **Admin → Users** or **Team Workers → Time Clock Access**; confirm `Time Clock` appears only when configured and can clock assigned workers in/out.
   - **Daily Overview, Offline & Shops:** Verify `/daily-overview` (under **My Work**), offline catalog auto-sync & **Shop Settings → Offline Mode**, creating a shop using another shop as template (`AddShopModal`), mobile Option A boxy UI layout on narrow viewport widths, and reusable `<Select>` dropdowns (anchored boxy popover on desktop and `< 8` options on mobile; searchable upper-centered card for `>= 8` options on mobile).

---

## 4. Production Cutover, Day-1 Setup & Rollback Posture

1. **Pre-deploy snapshot:** Neon automatically keeps point-in-time recovery (PITR) history; also create a named safety branch `backup/pre-v2-cutover` from Neon `main` right before deploy (takes 2 seconds, zero downtime).
2. **Pre-merge Render environment check:**
   `MultiPOS-upgrade` previously allowed any CORS origin (`aad0eae`), while `feat/v2-refactor` enforces `env.corsOrigins` in `backend/config/env.js` (defaults: `http://localhost:5173`, `https://pos-spincredible.vercel.app`, `https://multipos-orpin.vercel.app`). Before merging, verify Render's environment variables:
   - `DATABASE_URL` points to Neon PROD (`main`).
   - `JWT_ACCESS_SECRET` (>= 32 chars) and `JWT_REFRESH_SECRET` (>= 32 chars, **different** values) are set.
   - `CORS_ORIGIN` includes your live Vercel frontend URL if it differs from the default list above (comma-separated if multiple).
3. **Merge & auto-deploy via `MultiPOS-upgrade`:**
   - Merge `feat/v2-refactor` → `MultiPOS-upgrade` (clean fast-forward from `f54be9e`) and push `origin/MultiPOS-upgrade`. **Do NOT merge into Git `main`.**
   - Pushing `MultiPOS-upgrade` automatically triggers **both Render** (backend connected to Neon PROD DB, running strictly additive `initDB()` migrations on startup) and **Vercel** (frontend build, automatically installing `exceljs` and `papaparse` from `webapp/tuldokbenta_web/package.json`).
   - Monitor Render deploy logs first to confirm `✅ Database initialized successfully` and `GET /api/health` returns `200 { "status": "ok" }`.
   - Because every v2 schema change is **strictly additive**, the previous frontend bundle continues working cleanly during the brief window before Vercel finishes building.
4. **Verify live production:**
   - Once Vercel's `MultiPOS-upgrade` deploy finishes, verify login, active shop switching, till checkout, and new routes on production.
5. **Mandatory Day-1 Post-Cutover Setup Checklist:**
   - [ ] **Configure Shop Time Clock Access (`kiosk_clock_in_workers`):** Shop worker accounts (e.g. `spincredible-shop`) start with an **empty** allowlist (`can_use_time_clock: false`) and will **not** see Time Clock in the nav until a `super_admin` or manager with `workers.manage` assigns allowed workers via **Admin → Users** or **Team Workers → Time Clock Access**.
   - [ ] **Review Low-Stock Alert Settings per shop:** `shops.low_stock_config` defaults to **ON** (`default_threshold: 5`, `reminder_interval_hours: 5`, `include_out_of_stock: true`, all roles). Open **Inventory → Low-Stock Alerts** to mute (`No notif`) items that shouldn't pop up (e.g., giveaways/plastics) or adjust thresholds/frequency.
   - [ ] **Configure Commissions & Pay Profiles:** Set `fold` / `item_sales` / custom commission rates and worker pay profiles in **Payroll → Commissions**, **Services**, **Inventory**, and **Payroll → Pay Profiles**.
   - [ ] **Review Delegable Manager Permissions:** Open **Admin → Users** if any branch managers should receive `trash.restore`, `audit.view`, `sales.correct_dates`, or `workers.manage`.
6. **Post-cutover cleanup:**
   - Remember to point local `backend/.env` back to `dev/v2-refactor` (or delete staging credentials) after rehearsal.
   - After 24–72 hours of healthy production operation, delete the temporary Neon branches (`dev/v2-refactor`, `staging/v2-rehearsal`, `backup/pre-v2-cutover`) so you don't pay for idle storage/compute.
7. **Rollback posture:**
   - **Frontend rollback:** Roll back / redeploy the previous `MultiPOS-upgrade` deployment on Vercel.
   - **Backend rollback:** Roll back / redeploy the previous `MultiPOS-upgrade` deployment on Render — because v2 never drops existing columns or tables, the older backend remains schema-compatible (provided partial unique indexes enforce at least the same uniqueness for active rows).
   - **Emergency DB recovery:** Restore from Neon PITR or promote `backup/pre-v2-cutover` only in catastrophic scenarios (note any sales created after cutover would need reconciliation).
