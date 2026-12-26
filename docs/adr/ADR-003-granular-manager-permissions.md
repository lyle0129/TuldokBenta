# ADR-003: Granular Delegable Manager Permissions

- **Status:** Implemented
- **Date:** 2026-12-12
- **Chunks:** `05`, `06`, `07`
- **Depends on:** [ADR-001](ADR-001-database-branching-and-zero-data-loss-migrations.md), [ADR-002](ADR-002-soft-deletes-and-trash-recovery.md)

> **Implementation Notes (v2 Shipped):** `workers.manage` also covers configuring per-account Shop Time Clock allowlists via `GET /api/team/workers/clock-in-candidates` and `PUT /api/team/workers/:id/kiosk-workers` (super admins may also configure any account via `PUT /api/admin/users/:id/kiosk-workers`).

---

## Context

TuldokBenta currently enforces access via 3 fixed roles (`worker`, `manager`, `super_admin`) using `requireRole(...)`. All administrative capabilities — Audit Log viewing, Sale Date Corrections, and User Management — live exclusively behind `/api/admin/*` with router-level `requireRole("super_admin")` and **no `resolveShop`**.

In real shop operations, a business owner (`super_admin`) often wants to grant **specific elevated capabilities** to a trusted branch manager (for example, letting Manager A inspect the Audit Log for Branch 1, restore deleted sales, or manage Branch 1's worker accounts) **without** promoting them to `super_admin` across all shops.

---

## Decision

### 1. Hybrid Role + Per-User Permission Overrides (Keep 3 Base Roles)
Keep `users.role IN ('super_admin', 'manager', 'worker')` unchanged so existing users, tokens, and mental models remain 100% intact. Layer a fine-grained capability table on top.

Create `backend/config/schema/v2Permissions.js`:

```sql
CREATE TABLE IF NOT EXISTS user_permissions (
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission VARCHAR(60) NOT NULL,
  granted BOOLEAN NOT NULL DEFAULT TRUE,
  granted_by INT NULL REFERENCES users(id),
  granted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, permission)
);

CREATE INDEX IF NOT EXISTS idx_user_permissions_user
  ON user_permissions (user_id);
```

Why `granted BOOLEAN` instead of presence-only rows?
- Allows **opt-in grants** (`granted = TRUE`) for super-admin-like capabilities (`audit.view`, `trash.restore`, `sales.correct_dates`, `workers.manage`).
- Also allows **explicit revocations** (`granted = FALSE`) if a super admin wants a junior manager *not* to see `reports.pnl` or `expenses.manage`, without needing a 4th role!

### 2. Frozen Permission Registry (`backend/utils/permissions.js`)
Single source of truth for all granular capability strings (mirroring `ACTIONS` in `utils/audit.js`):

```js
export const PERMISSIONS = Object.freeze({
  AUDIT_VIEW: "audit.view",                 // Shop-scoped audit history
  TRASH_VIEW: "trash.view",                 // View Recently Deleted items
  TRASH_RESTORE: "trash.restore",           // Restore soft-deleted items
  SALES_CORRECT_DATES: "sales.correct_dates", // Correct created_at / paid_at
  WORKERS_MANAGE: "workers.manage",         // Create/edit/deactivate/reset workers in own shops
  EXPENSES_MANAGE: "expenses.manage",       // Create/edit/delete/import expenses & categories
  REPORTS_PNL: "reports.pnl",               // Consolidated Gross-Expense-Net P&L + XLSX export
});

export const MANAGER_DEFAULT_PERMISSIONS = Object.freeze([
  PERMISSIONS.TRASH_VIEW,
  PERMISSIONS.EXPENSES_MANAGE,
  PERMISSIONS.REPORTS_PNL,
]);
```

**Resolution formula (`resolveEffectivePermissions(role, overrideRows)`):**
1. If `role === "super_admin"` → implicitly has **all** `Object.values(PERMISSIONS)` (overrides ignored).
2. If `role === "worker"` → `[]` (granular delegation is for managers; workers use base worker routes).
3. If `role === "manager"` → start with `new Set(MANAGER_DEFAULT_PERMISSIONS)`:
   - For each row in `user_permissions`: if `row.granted === true`, add `row.permission`; if `row.granted === false`, delete `row.permission`.
   - Ignore any unknown permission key not present in `PERMISSIONS`.

### 3. JWT Claims, Middleware & Immediate Revocation
- **Access Token (`backend/utils/tokens.js`):** Add `permissions: string[]` (the resolved effective permissions array) to the access token payload alongside `{ sub, username, role, shops }`.
  - Keep `requireRealAuth` / `requireAuth` stateless (no DB round-trip per till request).
  - `/api/auth/login`, `/api/auth/refresh`, and `/api/auth/me` compute and return `user.permissions`.
- **Middleware (`backend/middleware/auth.js`):**
  ```js
  export const requirePermission = (permission) => (req, res, next) => {
    if (req.user?.role === "super_admin") return next();
    if (Array.isArray(req.user?.permissions) && req.user.permissions.includes(permission)) {
      return next();
    }
    return res.status(403).json({ message: "You do not have permission for this action" });
  };
  ```
- **Revocation / Propagation:** When a `super_admin` updates a manager's permissions via `PUT /api/admin/users/:id/permissions`:
  - Increment `users.token_version = token_version + 1` in the same `sql.transaction([...])` (optional: force refresh or let the user refresh cleanly). Note: access tokens live up to `ACCESS_TOKEN_TTL` (60m); bumping `token_version` blocks stale refresh tokens, and calling `/api/auth/me` on the frontend can also hydrate updated permissions if desired, OR bumping `token_version` signs the manager out on next refresh so they get the exact new claims immediately on re-login.
  - Record transactional `auditQuery` with new action `ACTIONS.user.permissionsChanged` (`"user.permissions_changed"`) capturing `{ before, after }`.

### 4. Strict Tenant Isolation for Delegated Manager Routes
`backend/routes/admin.js:52` documents a core security boundary:
> *"Adding a manager-reachable route here would break that reasoning; put such a route on a shop-scoped path with `resolveShop` instead."*

Therefore, **every** manager-reachable delegated endpoint lives on a **shop-scoped router** behind `requireRealAuth, resolveShop, requirePermission(...)`:

| Capability | Shop-Scoped Endpoint | Security Guardrails |
|---|---|---|
| `audit.view` | `GET /api/audit` | Reuses `auditController` query builder, **hard-pinned** to `shop_id = req.shopId` (ignores any `shop_id` query param; never leaks global/auth-failed events with `shop_id IS NULL` or other shops' events). |
| `trash.view` / `trash.restore` | `GET /api/trash`, `POST /api/trash/:entityType/:id/restore` | Scoped strictly to `req.shopId`. |
| `sales.correct_dates` | `PATCH /api/sales/:table/:id/dates` | Reuses `correctSaleDates` logic with `WHERE id = $id AND shop_id = $shopId AND deleted_at IS NULL`. Transactional `sale.date_corrected` audit. |
| `workers.manage` | `GET/POST/PUT /api/team/workers`, `POST /api/team/workers/:id/deactivate`, `/reactivate`, `/reset-password` | **Hard invariants:** (1) Can ONLY list/create/modify accounts with `role = 'worker'` (refuses 403 on any `manager` or `super_admin` target); (2) Newly created workers are auto-assigned **only** to `req.shopId` (and `manager_id = req.user.id`); (3) Manager can only edit/deactivate workers assigned to `req.shopId` (and matching `manager_id IS NULL OR manager_id = req.user.id`); (4) Cannot change `role` or assign shops outside `req.user.shops`. |
| `expenses.manage` | `/api/expenses/*`, `/api/expense-categories/*` | Scoped strictly to `req.shopId`. |
| `reports.pnl` | `GET /api/expenses` (used with sales) / `/financial-report` | Scoped strictly to `req.shopId`. |

Super-admin cross-shop endpoints under `/api/admin/*` remain untouched and `super_admin`-only, with one new endpoint added:
- `PUT /api/admin/users/:id/permissions` — Accepts `{ permissions: { [key]: boolean } }`, validates keys against `PERMISSIONS`, refuses if target is not a `manager` (400), updates `user_permissions` + transactional `user.permissions_changed` audit.
- `GET /api/admin/users` includes each user's resolved `permissions` and `permission_overrides`.

### 5. Frontend Single-Source-of-Truth Access Control
- Extend `webapp/tuldokbenta_web/src/components/shared/navItems.js`:
  - Items (not just groups) may specify `roles` and optional `permission` (e.g., `{ to: "/audit", label: "Audit Log", permission: "audit.view" }`, `{ to: "/trash", label: "Recently Deleted", permission: "trash.view" }`, `{ to: "/team", label: "Workers & Team", roles: MANAGERS }`).
  - Export `canAccessItem(user, item)` and `accessForPath(path)` so `Navbar.jsx` and `RequireRole.jsx` (updated to accept `permission`) stay 100% synchronized.
- **Super Admin UI (`AdminUsers.jsx`):** Add a `"Permissions"` drawer/modal on manager rows showing checkboxes for each delegable capability with clear descriptions and `(Default)` badges.
- **Manager Audit Page (`/audit`):** Reuses `AuditFilters` (hiding the Shop dropdown because it is locked to the active shop), `AuditList`, and `useAuditLog` pointed at `GET /api/audit`.

---

## Edge Cases & Guardrails
- **Privilege escalation prevention:** A manager with `workers.manage` can NEVER promote a worker to `manager`, edit their own permissions, or touch a worker who belongs exclusively to another shop.
- **Multi-shop manager:** Because `user_permissions` is per-user and shop access comes from `user_shops`, granting a manager `audit.view` lets them view audit logs for whichever of *their assigned shops* is currently active in `X-Shop-Id`. (Per-shop permission matrices are explicitly avoided as unnecessary complexity.)
- **Existing tokens on deploy:** Managers already signed in when Chunk `05` deploys have no `permissions` claim in their pre-deploy JWT until refresh. Mitigation: in `requirePermission`, if `req.user.role === "manager"` and `req.user.permissions === undefined` (legacy pre-v2 token), fall back to `MANAGER_DEFAULT_PERMISSIONS` so existing live manager sessions don't break mid-shift!

---

## Chunk Breakdown

- **Chunk `05` — Permissions Schema, Registry & Middleware:**
  - `backend/config/schema/v2Permissions.js`, `backend/utils/permissions.js` (+ unit tests), JWT `permissions` claim in `utils/tokens.js` & `authController.js`, `requirePermission` in `middleware/auth.js`, `PUT /api/admin/users/:id/permissions` in `adminUsersController.js`.
- **Chunk `06` — Shop-Scoped Delegated Routes:**
  - `GET /api/audit` (shop-scoped), `PATCH /api/sales/:table/:id/dates` (shop-scoped), and `/api/team/workers/*` CRUD with strict worker-only & shop-scope enforcement + tests.
- **Chunk `07` — Frontend Permissions UI, Manager Audit & Team Views:**
  - Update `navItems.js` & `RequireRole.jsx` for permission checks; add Permissions modal in `AdminUsers.jsx`; add Manager `/audit` page, shop-scoped Date Correction button on `ClosedSales`/`OpenSales` when `sales.correct_dates` is granted, and Manager `/team` workers management screen.
