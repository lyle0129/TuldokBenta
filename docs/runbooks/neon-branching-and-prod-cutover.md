# Runbook: Neon Database Branching, Localhost Isolation & Production Cutover

This runbook governs how TuldokBenta v2 refactoring is developed, tested, and merged safely against a **live production database with real client data**.

> **Golden Rule:** Your local machine must **never** hold the production `DATABASE_URL`. All local development and testing runs against a copy-on-write **Neon database branch** paired with an isolated **Git feature branch**.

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
   git checkout main
   git pull origin main
   git checkout -b feat/v2-refactor
   ```
   For each implementation chunk (see [ADR README](../adr/README.md#chunked-implementation-roadmap)), optionally branch off `feat/v2-refactor` (e.g. `feat/v2-chunk-01-soft-delete-schema`) and merge back into `feat/v2-refactor` after tests pass.

2. **Point `backend/.env` to `dev/v2-refactor`:**
   Open `backend/.env` (gitignored) and set:
   ```env
   PORT=5001
   NODE_ENV=development
   DATABASE_URL=postgresql://<user>:<pass>@<dev-v2-refactor-endpoint>.neon.tech/<db>?sslmode=require
   JWT_ACCESS_SECRET=<local-dev-secret-at-least-32-chars>
   JWT_REFRESH_SECRET=<different-local-dev-secret-at-least-32-chars>
   LEGACY_UNAUTH=false
   ```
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

## 3. Pre-Cutover Production Rehearsal (Mandatory Before Merging to `main`)

Because production continues accepting real client sales while `feat/v2-refactor` is developed, **never merge directly from `dev/v2-refactor` testing**. Rehearse against a brand-new snapshot of live production first:

1. **Create a fresh Neon branch** named `staging/v2-rehearsal` branched from **current `main`** (production).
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
3. **Boot 1 (Migration test):** Point local `backend/.env` to `staging/v2-rehearsal` and run `npm start`.
   - Confirm clean startup (`✅ Database initialized successfully`) with zero errors.
4. **Boot 2 (Idempotency test):** Stop the server (`Ctrl+C`) and run `npm start` a second time.
   - Confirm clean startup with zero `duplicate_object`, `duplicate_table`, or constraint errors.
5. **Re-run the row count query above:**
   - Every existing table's count must match the pre-boot baseline **100%**.
6. **Verify constraints & indexes:**
   ```sql
   SELECT indexname, indexdef
   FROM pg_indexes
   WHERE schemaname = 'public'
     AND (indexname LIKE '%active_unique%' OR indexname LIKE 'idx_%')
   ORDER BY tablename, indexname;
   ```
7. **Smoke-test the frontend** against `staging/v2-rehearsal`:
   - Sign in as `super_admin`, `manager`, and `worker`.
   - Verify existing open sales, closed sales, inventory, services, payment methods, and historical reporting totals match production.
   - Exercise soft delete + restore, granular permissions, worker EOD overview, offline catalog sync, expenses + CSV import, P&L report + XLSX export, and schedule/attendance/payslip flows.

---

## 4. Production Cutover & Rollback Posture

1. **Pre-deploy snapshot:** Neon automatically keeps point-in-time recovery (PITR) history, and you may also create a named safety branch `backup/pre-v2-cutover` from `main` right before deploy (takes 2 seconds, zero downtime).
2. **Merge & deploy backend first:**
   - Merge `feat/v2-refactor` → `main`.
   - Deploy backend; inspect deploy logs to confirm `✅ Database initialized successfully` and `GET /api/health` returns `200 { "status": "ok" }`.
   - Because every v2 schema change is **strictly additive**, the previous frontend bundle continues working cleanly during the brief window before the new frontend finishes building.
3. **Deploy frontend:**
   - Trigger/confirm frontend deploy (Vercel).
   - Verify login, active shop switching, till checkout, and new routes on production.
4. **Post-cutover cleanup:**
   - After 24–72 hours of healthy production operation, delete the temporary Neon branches (`dev/v2-refactor`, `staging/v2-rehearsal`, `backup/pre-v2-cutover`) so you don't pay for idle storage/compute.
5. **Rollback posture:**
   - **Frontend rollback:** Redeploy the previous frontend commit/deployment on Vercel.
   - **Backend rollback:** Redeploy the previous backend commit — because v2 never drops existing columns or tables, the older backend remains schema-compatible (provided partial unique indexes enforce at least the same uniqueness for active rows).
   - **Emergency DB recovery:** Restore from Neon PITR or promote `backup/pre-v2-cutover` only in catastrophic scenarios (note any sales created after cutover would need reconciliation).
