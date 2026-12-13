// utils/permissions.js
// Granular delegable manager permissions registry and pure resolution helpers (ADR-003).
//
// Deliberately pure (no config/db.js import) so unit and property tests run
// without DATABASE_URL or JWT secrets.

/**
 * Frozen registry of all granular capability keys.
 * Mirrors the frozen vocabulary pattern of ACTIONS in utils/audit.js.
 */
export const PERMISSIONS = Object.freeze({
  AUDIT_VIEW: "audit.view",
  TRASH_VIEW: "trash.view",
  TRASH_RESTORE: "trash.restore",
  SALES_CORRECT_DATES: "sales.correct_dates",
  WORKERS_MANAGE: "workers.manage",
  EXPENSES_MANAGE: "expenses.manage",
  REPORTS_PNL: "reports.pnl",
});

export const ALL_PERMISSIONS = Object.freeze(Object.values(PERMISSIONS));

export const MANAGER_DEFAULT_PERMISSIONS = Object.freeze([
  PERMISSIONS.TRASH_VIEW,
  PERMISSIONS.EXPENSES_MANAGE,
  PERMISSIONS.REPORTS_PNL,
]);

const VALID_PERMISSION_SET = new Set(ALL_PERMISSIONS);

const badRequest = (message) => {
  const error = new Error(message);
  error.status = 400;
  return error;
};

/** Returns true iff `key` is a known permission string from PERMISSIONS. */
export const isValidPermission = (key) =>
  typeof key === "string" && VALID_PERMISSION_SET.has(key);

/**
 * Resolves the effective sorted permission array for a role + DB override rows.
 *
 * - super_admin: all permissions (overrides ignored)
 * - worker: [] (granular delegation applies only to managers)
 * - manager: starts from MANAGER_DEFAULT_PERMISSIONS, applies boolean overrides,
 *            ignores unknown keys, returns deterministic sorted array
 */
export const resolveEffectivePermissions = (role, overrideRows = []) => {
  if (role === "super_admin") {
    return [...ALL_PERMISSIONS].sort();
  }
  if (role !== "manager") {
    return [];
  }

  const effective = new Set(MANAGER_DEFAULT_PERMISSIONS);
  for (const row of overrideRows ?? []) {
    if (!row || !isValidPermission(row.permission)) continue;
    if (row.granted === true) {
      effective.add(row.permission);
    } else if (row.granted === false) {
      effective.delete(row.permission);
    }
  }

  return Array.from(effective).sort();
};

/**
 * Converts override rows (`{ permission, granted }[]`) into a clean
 * `{ [permission]: boolean }` map containing only valid permission keys.
 */
export const buildOverrideMap = (overrideRows = []) => {
  const overrides = {};
  for (const row of overrideRows ?? []) {
    if (!row || !isValidPermission(row.permission)) continue;
    if (typeof row.granted !== "boolean") continue;
    overrides[row.permission] = row.granted;
  }
  return overrides;
};

/**
 * Validates and extracts `{ permissions: { [key]: boolean } }` from an admin
 * PUT /api/admin/users/:id/permissions request body, throwing a 400 on invalid input.
 */
export const parsePermissionOverridesPayload = (body) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Request body must be an object");
  }

  const { permissions } = body;
  if (!permissions || typeof permissions !== "object" || Array.isArray(permissions)) {
    throw badRequest("permissions must be an object mapping permission keys to booleans");
  }

  const parsed = {};
  for (const [key, value] of Object.entries(permissions)) {
    if (!isValidPermission(key)) {
      throw badRequest(`Unknown permission: ${key}`);
    }
    if (typeof value !== "boolean") {
      throw badRequest(`Permission "${key}" must be a boolean`);
    }
    parsed[key] = value;
  }

  return parsed;
};

/**
 * Loads and resolves a user's effective permissions using the passed `sql` tag.
 * Skips querying `user_permissions` for super_admin and worker roles.
 */
export const loadUserPermissions = async (sql, userId, role) => {
  if (role !== "manager") {
    return resolveEffectivePermissions(role);
  }

  const rows = await sql`
    SELECT permission, granted
      FROM user_permissions
     WHERE user_id = ${userId}
  `;

  return resolveEffectivePermissions(role, rows);
};
