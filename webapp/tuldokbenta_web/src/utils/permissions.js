// utils/permissions.js
// Frontend mirror of backend/utils/permissions.js.
//
// Keeps capability strings, manager default permissions, human-readable UI
// metadata, and the client-side `hasPermission` check in one place so nav,
// route guards, and page action buttons never drift from the server.

export const PERMISSIONS = Object.freeze({
  AUDIT_VIEW: "audit.view",
  TRASH_VIEW: "trash.view",
  TRASH_RESTORE: "trash.restore",
  SALES_CORRECT_DATES: "sales.correct_dates",
  WORKERS_MANAGE: "workers.manage",
  EXPENSES_MANAGE: "expenses.manage",
  REPORTS_PNL: "reports.pnl",
});

export const MANAGER_DEFAULT_PERMISSIONS = Object.freeze([
  PERMISSIONS.TRASH_VIEW,
  PERMISSIONS.EXPENSES_MANAGE,
  PERMISSIONS.REPORTS_PNL,
]);

export const PERMISSION_DEFINITIONS = Object.freeze([
  {
    key: PERMISSIONS.TRASH_VIEW,
    label: "View Recently Deleted",
    description:
      "Inspect soft-deleted sales, inventory, services, and payment methods in assigned shops.",
    defaultForManager: true,
  },
  {
    key: PERMISSIONS.TRASH_RESTORE,
    label: "Restore Deleted Items",
    description:
      "Restore soft-deleted records from Recently Deleted (including re-deducting stock when required).",
    defaultForManager: false,
  },
  {
    key: PERMISSIONS.AUDIT_VIEW,
    label: "View Shop Audit Log",
    description: "Browse the audit history for assigned shops.",
    defaultForManager: false,
  },
  {
    key: PERMISSIONS.SALES_CORRECT_DATES,
    label: "Correct Sale Dates",
    description:
      "Adjust created_at and paid_at timestamps on open and closed sales in assigned shops.",
    defaultForManager: false,
  },
  {
    key: PERMISSIONS.WORKERS_MANAGE,
    label: "Manage Team Workers",
    description:
      "Create, edit, deactivate, reactivate, and reset passwords for worker accounts in assigned shops.",
    defaultForManager: false,
  },
  {
    key: PERMISSIONS.EXPENSES_MANAGE,
    label: "Manage Expenses & Categories",
    description:
      "Create, edit, delete, and import expenses and expense categories in assigned shops.",
    defaultForManager: true,
  },
  {
    key: PERMISSIONS.REPORTS_PNL,
    label: "View Profit & Loss Reports",
    description:
      "Access consolidated Gross–Expense–Net P&L reporting and P&L exports.",
    defaultForManager: true,
  },
]);

/**
 * Checks whether a user object holds a given granular capability.
 *
 * Mirrors backend `requirePermission`:
 *   - `super_admin` always has every capability.
 *   - `manager` checks `user.permissions`, falling back to
 *     `MANAGER_DEFAULT_PERMISSIONS` when `user.permissions === undefined`
 *     (pre-v2 tokens or legacy session fixtures).
 *   - `worker` (and any unknown/missing role) is always false.
 *
 * @param {{ role?: string, permissions?: string[] } | null | undefined} user
 * @param {string} permission
 * @returns {boolean}
 */
export const hasPermission = (user, permission) => {
  if (!user || !permission) return false;
  if (user.role === "super_admin") return true;
  if (user.role !== "manager") return false;
  if (user.permissions === undefined) {
    return MANAGER_DEFAULT_PERMISSIONS.includes(permission);
  }
  return Array.isArray(user.permissions) && user.permissions.includes(permission);
};

/**
 * Builds the initial `{ [permissionKey]: boolean }` map for the Permissions modal
 * from a manager user record returned by `GET /api/admin/users`.
 *
 * @param {{ permissions?: string[], permission_overrides?: Array<{permission: string, granted: boolean}> | Record<string, boolean> } | null | undefined} user
 * @returns {Record<string, boolean>}
 */
export const initialPermissionMap = (user) => {
  const active = new Set(
    Array.isArray(user?.permissions)
      ? user.permissions
      : MANAGER_DEFAULT_PERMISSIONS
  );

  if (!Array.isArray(user?.permissions) && user?.permission_overrides) {
    if (Array.isArray(user.permission_overrides)) {
      for (const row of user.permission_overrides) {
        if (!row?.permission) continue;
        if (row.granted === true) active.add(row.permission);
        else if (row.granted === false) active.delete(row.permission);
      }
    } else if (typeof user.permission_overrides === "object") {
      for (const [key, granted] of Object.entries(user.permission_overrides)) {
        if (granted === true) active.add(key);
        else if (granted === false) active.delete(key);
      }
    }
  }

  const map = {};
  for (const def of PERMISSION_DEFINITIONS) {
    map[def.key] = active.has(def.key);
  }
  return map;
};
