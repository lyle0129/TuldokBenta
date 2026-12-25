import { clearQueryCache } from "./queryClient";
import {
  clearActiveShop,
  clearSession,
  getActiveShopId,
  getSession,
  setSession,
} from "./utils/session";

export const API_BASE_URL =
  import.meta.env.VITE_API_URL ?? "http://localhost:5001/api";

/**
 * A failed request, carrying the server's own explanation.
 *
 * The backend answers oversell with 400 {"message":"Not enough stock for X"};
 * mutations surface `error.message` to the user, so that reason has to survive
 * the trip out of fetch rather than being flattened to "request failed".
 */
export class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

const bodyFrom = async (res) => {
  try {
    return await res.json();
  } catch {
    return null;
  }
};

const CONNECTION_MESSAGE = "Could not reach the server. Check your connection.";

/**
 * The two endpoints that carry a credential in the body instead of a header.
 *
 * These are the ONLY paths that go out without an Authorization header. The
 * other three under /auth mount requireAuth on the server and are refused
 * outright without one — /auth/change-password and /auth/logout both need the
 * token of the very session they are acting on.
 *
 * Kept separate from isAuthPath below on purpose. The two rules look similar and
 * are not: this one is about what the server needs in order to identify you, and
 * that one is about what a 401 from a given path means.
 */
const isCredentialPath = (path) =>
  path === "/auth/login" || path === "/auth/refresh";

/**
 * The auth endpoints, which never trigger a silent refresh.
 *
 * A 401 from /auth/login means the password is wrong and a 401 from
 * /auth/change-password means the *current* password is wrong — neither is a
 * stale access token, so refreshing would be answering the wrong question. And a
 * 401 from /auth/refresh itself must not trigger another refresh, or an expired
 * refresh token loops forever.
 */
const isAuthPath = (path) => path.startsWith("/auth/");

/**
 * The paths that must not carry X-Shop-Id.
 *
 * /auth/* identifies the person, not a shop, and two of its endpoints are how a
 * session begins — there is no shop to name yet.
 *
 * /admin/* is the super-admin surface, and it mounts no resolveShop at all: a
 * super admin acts across shops there, and every route takes its subject as an
 * explicit path or body parameter instead (see backend/routes/admin.js). Sending
 * the header would be harmless and misleading — it would read as though the
 * route were scoped by it.
 */
const isShopExemptPath = (path) =>
  path.startsWith("/auth/") || path.startsWith("/admin/");

/**
 * The 403 that means the stored shop is no longer this user's to act on.
 *
 * Matched on the server's own wording (middleware/shopScope.js) because 403 is
 * also what requireRole answers, and those two need opposite handling: a role
 * refusal is a page the user may not see and clearing their shop would not help,
 * while this one is recoverable by choosing a different shop.
 */
const isUnassignedShopMessage = (message) =>
  message === "You are not assigned to that shop" || message === "Shop not found";

/**
 * One refresh, however many requests hit 401 at once.
 *
 * The till fires several queries the moment it mounts. Without this, an expired
 * access token would start a refresh per query, and the last response to land
 * would install a token the earlier ones had already replaced.
 */
let refreshInFlight = null;

// Three outcomes, not two. "The server said no" and "the server did not answer"
// must not be conflated: a cashier whose connection drops would otherwise be
// signed out mid-shift, and signing back in also needs the network — leaving
// them stranded on the one screen built to work without one.
const REFRESHED = "refreshed";
const REFUSED = "refused";
const OFFLINE = "offline";

/**
 * Trades the refresh token for a new access token.
 *
 * A bare fetch on purpose, not a recursive apiRequest: a refresh must not be
 * subject to the 401 handling it exists to implement.
 */
const performRefresh = async () => {
  const session = getSession();
  if (!session?.refreshToken) return REFUSED;

  let res;
  try {
    res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });
  } catch {
    return OFFLINE;
  }

  if (!res.ok) return REFUSED;

  // The response carries `user` and `shops` alongside the token, re-read from
  // the database rather than copied off the old token, so this is the moment a
  // demotion or a reassignment reaches the UI. It carries no new refreshToken —
  // there is no rotation by design — so the existing one is kept.
  const { accessToken, user, shops } = await res.json();
  setSession({ ...session, accessToken, user, shops });
  return REFRESHED;
};

/**
 * The single fetch wrapper every query and mutation goes through.
 *
 * Throws on a non-2xx or an unreachable server, which is what TanStack Query
 * needs in order to tell a failed query from an empty one — the hand-rolled
 * hooks this replaced caught everything and left the UI showing an empty list.
 *
 * @param {string} path path below API_BASE_URL, e.g. "/inventory"
 * @param {{ method?: string, body?: unknown, rawBody?: Blob, shopId?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<any>} the parsed JSON body, or null for 204
 */
export const apiRequest = async (
  path,
  // `_retry` is internal and never passed by a caller. It is what makes "at most
  // one retry per 401" structural rather than a matter of care: the retried
  // request cannot itself retry.
  //
  // `rawBody` is a File or Blob sent as-is, for the one thing this API takes that
  // is not JSON: a shop's receipt logo. It goes through here rather than around
  // it so an upload inherits the Authorization header, the X-Shop-Id header, the
  // single-flight 401 refresh and the 403 shop recovery — all of which a bare
  // fetch would have had to reimplement or, more likely, quietly omit.
  //
  // A Blob is re-readable, which is what makes it safe to replay on the retry
  // below. A stream would not be, and must not be passed here.
  //
  // `shopId` overrides the active shop for this one request. It exists for the
  // offline sync and nothing else: a queued sale carries the shop it was taken
  // at, and a cashier can queue at one branch, switch, and sync later — so
  // reading the active shop at sync time would put the sale in the wrong books.
  // Every other caller must leave it alone and let the active shop decide.
  { method = "GET", body, rawBody, shopId: shopIdOverride, signal, _retry = false } = {}
) => {
  const session = isCredentialPath(path) ? null : getSession();
  const shopId = isShopExemptPath(path)
    ? null
    : (shopIdOverride ?? getActiveShopId());

  // The image's own type, which is also what the server matches on to decide
  // whether to parse the body at all.
  const contentType = rawBody
    ? { "Content-Type": rawBody.type }
    : body === undefined
      ? null
      : { "Content-Type": "application/json" };

  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        ...contentType,
        ...(session?.accessToken
          ? { Authorization: `Bearer ${session.accessToken}` }
          : null),
        ...(shopId ? { "X-Shop-Id": String(shopId) } : null),
      },
      body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
      signal,
    });
  } catch (error) {
    // An aborted request is Query retiring a superseded fetch, not a failure
    // worth reporting — let it propagate untranslated.
    if (error?.name === "AbortError") throw error;
    throw new ApiError(CONNECTION_MESSAGE, 0);
  }

  if (res.status === 401 && !_retry && !isAuthPath(path)) {
    refreshInFlight ??= performRefresh().finally(() => {
      refreshInFlight = null;
    });
    const outcome = await refreshInFlight;

    if (outcome === REFRESHED) {
      // The override rides along. Dropping it here would make a retried offline
      // sync silently land in the active shop instead — the one bug the option
      // exists to prevent, arriving through the one path nobody looks at.
      return apiRequest(path, {
        method,
        body,
        rawBody,
        shopId: shopIdOverride,
        signal,
        _retry: true,
      });
    }

    // Unreachable server: the session may well still be good. Fail this one
    // request the way any other network failure fails and leave the user
    // signed in.
    if (outcome === OFFLINE) throw new ApiError(CONNECTION_MESSAGE, 0);

    clearSession();
    clearQueryCache();
    // A hard navigation rather than a router navigate: apiRequest is called from
    // hooks and mutations with no router context, and a full reload is the
    // cleanest way to drop in-memory state alongside the cleared cache.
    window.location.assign("/login");
    return null;
  }

  if (!res.ok) {
    const errorBody = await bodyFrom(res);
    const message = errorBody?.message || `Request failed (${res.status})`;

    // The shop this request named is not one this user may act on any more.
    // Keeping it selected would 403 every query on the page forever, so drop it
    // and send them back to the picker — the same shape as the 401 path above,
    // and for the same reason: apiRequest is called from hooks and mutations
    // with no router context, and a full reload is the cleanest way to drop
    // in-memory state alongside the cleared cache.
    //
    // clearActiveShop rather than the picker's setShop: importing hooks from
    // here would close the api -> session import edge into a cycle, which is
    // exactly what utils/session.js is factored to avoid.
    //
    // Only when the shop came from the store. An overridden shop is some *other*
    // shop — an offline sale queued at a branch this user has since lost access
    // to — and clearing the selection would eject the cashier out of the shop
    // they are standing in over a row they cannot sync anyway. That 403 is the
    // offline page's to render against the row.
    if (
      res.status === 403 &&
      shopId &&
      shopIdOverride === undefined &&
      isUnassignedShopMessage(message)
    ) {
      clearActiveShop();
      clearQueryCache();
      window.location.assign("/select-shop");
      return null;
    }

    throw new ApiError(message, res.status, errorBody);
  }

  if (res.status === 204) return null;
  return res.json();
};

/**
 * Fetches soft-deleted records for the active shop.
 *
 * @param {{ type?: string, limit?: number, offset?: number, signal?: AbortSignal }} [params]
 */
export const getTrash = ({ type = "all", limit = 50, offset = 0, signal } = {}) => {
  const qs = new URLSearchParams();
  qs.set("type", type || "all");
  if (limit !== undefined && limit !== null) qs.set("limit", String(limit));
  if (offset !== undefined && offset !== null && offset > 0) {
    qs.set("offset", String(offset));
  }
  return apiRequest(`/trash?${qs.toString()}`, { signal });
};

/**
 * Restores a soft-deleted record in the active shop.
 *
 * @param {string} entityType
 * @param {number|string} id
 */
export const restoreTrashItem = (entityType, id) =>
  apiRequest(
    `/trash/${encodeURIComponent(entityType)}/${encodeURIComponent(id)}/restore`,
    { method: "POST" }
  );

/**
 * Updates a manager's granular permission overrides (super_admin only).
 *
 * @param {number|string} userId
 * @param {Record<string, boolean>} permissions
 */
export const updateUserPermissions = (userId, permissions) =>
  apiRequest(`/admin/users/${encodeURIComponent(userId)}/permissions`, {
    method: "PUT",
    body: { permissions },
  });

/**
 * Replaces the list of worker accounts a kiosk worker account may clock in
 * on the Shop Time Clock (super_admin only).
 */
export const setUserKioskWorkers = (userId, workerIds) =>
  apiRequest(`/admin/users/${encodeURIComponent(userId)}/kiosk-workers`, {
    method: "PUT",
    body: { worker_ids: workerIds },
  });

/** Lists workers assigned to the active shop (`workers.manage` permission). */
export const getTeamWorkers = ({ signal } = {}) =>
  apiRequest("/team/workers", { signal });

/** Lists worker accounts eligible to be assigned to a shop Time Clock list. */
export const getTeamClockInCandidates = ({ signal } = {}) =>
  apiRequest("/team/workers/clock-in-candidates", { signal });

/** Replaces the Time Clock allowlist for a worker account in the active shop. */
export const setTeamWorkerKioskWorkers = (id, workerIds) =>
  apiRequest(`/team/workers/${encodeURIComponent(id)}/kiosk-workers`, {
    method: "PUT",
    body: { worker_ids: workerIds },
  });

/** Creates a worker account assigned to the active shop. */
export const createTeamWorker = (worker) =>
  apiRequest("/team/workers", { method: "POST", body: worker });

/** Updates a worker's editable fields (e.g. `full_name`) in the active shop. */
export const updateTeamWorker = (id, updates) =>
  apiRequest(`/team/workers/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: updates,
  });

/** Deactivates a worker account in the active shop. */
export const deactivateTeamWorker = (id) =>
  apiRequest(`/team/workers/${encodeURIComponent(id)}/deactivate`, {
    method: "POST",
  });

/** Reactivates a worker account in the active shop. */
export const reactivateTeamWorker = (id) =>
  apiRequest(`/team/workers/${encodeURIComponent(id)}/reactivate`, {
    method: "POST",
  });

/** Resets a worker's password in the active shop. */
export const resetTeamWorkerPassword = (id, password) =>
  apiRequest(`/team/workers/${encodeURIComponent(id)}/reset-password`, {
    method: "POST",
    body: { password },
  });

const optionalDeleteReason = (reasonOrOptions) => {
  const raw =
    typeof reasonOrOptions === "string"
      ? reasonOrOptions
      : reasonOrOptions?.reason;
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  return trimmed ? { reason: trimmed } : undefined;
};

/** Lists expense categories for the active shop (active and inactive). */
export const getExpenseCategories = ({ signal } = {}) =>
  apiRequest("/expense-categories", { signal });

/** Creates an expense category in the active shop. */
export const createExpenseCategory = (category) =>
  apiRequest("/expense-categories", { method: "POST", body: category });

/** Seeds starter expense categories (`"laundry"` or `"general"`) for the active shop. */
export const seedExpenseCategories = (templateOrBody) => {
  const body =
    typeof templateOrBody === "string"
      ? { template: templateOrBody }
      : templateOrBody;
  return apiRequest("/expense-categories/seed", { method: "POST", body });
};

/** Updates an expense category (`name`, `is_active`) in the active shop. */
export const updateExpenseCategory = (id, updates) =>
  apiRequest(`/expense-categories/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: updates,
  });

/** Reorders expense categories in the active shop. */
export const reorderExpenseCategories = (orderedIds) =>
  apiRequest("/expense-categories/reorder", {
    method: "PUT",
    body: { orderedIds },
  });

/** Soft-deletes an expense category in the active shop with an optional reason. */
export const deleteExpenseCategory = (id, reason) => {
  const body = optionalDeleteReason(reason);
  return apiRequest(`/expense-categories/${encodeURIComponent(id)}`, {
    method: "DELETE",
    ...(body ? { body } : {}),
  });
};

/**
 * Lists expenses for the active shop with optional date, category, source, search, and pagination filters.
 *
 * @param {{ from?: string, to?: string, category_id?: number|string, source?: string, q?: string, limit?: number, offset?: number, paginated?: boolean, signal?: AbortSignal }} [params]
 */
export const getExpenses = ({
  from,
  to,
  category_id,
  source,
  q,
  limit,
  offset,
  paginated,
  signal,
} = {}) => {
  const qs = new URLSearchParams();
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  if (category_id !== undefined && category_id !== null && category_id !== "") {
    qs.set("category_id", String(category_id));
  }
  if (source && source !== "all") qs.set("source", source);
  if (q && q.trim()) qs.set("q", q.trim());
  if (limit !== undefined && limit !== null) qs.set("limit", String(limit));
  if (offset !== undefined && offset !== null) qs.set("offset", String(offset));
  if (paginated) qs.set("paginated", "true");
  const query = qs.toString();
  return apiRequest(query ? `/expenses?${query}` : "/expenses", { signal });
};

/** Creates an expense entry in the active shop. */
export const createExpense = (expense) =>
  apiRequest("/expenses", { method: "POST", body: expense });

/** Updates an expense entry in the active shop. */
export const updateExpense = (id, updates) =>
  apiRequest(`/expenses/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: updates,
  });

/** Soft-deletes an expense entry in the active shop with an optional reason. */
export const deleteExpense = (id, reason) => {
  const body = optionalDeleteReason(reason);
  return apiRequest(`/expenses/${encodeURIComponent(id)}`, {
    method: "DELETE",
    ...(body ? { body } : {}),
  });
};

/** Checks which CSV import hashes already exist in the active shop. */
export const checkExpenseImportHashes = (hashes) =>
  apiRequest("/expenses/import/check", {
    method: "POST",
    body: { hashes },
  });

/** Bulk-imports validated CSV expense rows into the active shop. */
export const importExpenses = (rows) =>
  apiRequest("/expenses/import", {
    method: "POST",
    body: { rows },
  });

/** Lists active workers in the active shop with their pay profile settings. */
export const getPayProfiles = ({ signal } = {}) =>
  apiRequest("/payroll/profiles", { signal });

/** Creates or updates a worker's pay profile in the active shop. */
export const upsertPayProfile = (userId, profile) =>
  apiRequest(`/payroll/profiles/${encodeURIComponent(userId)}`, {
    method: "PUT",
    body: profile,
  });

const scheduleQueryPath = (basePath, monthOrOptions, maybeOptions) => {
  const isStr = typeof monthOrOptions === "string";
  const month = isStr ? monthOrOptions : monthOrOptions?.month;
  const scope = isStr ? maybeOptions?.scope : monthOrOptions?.scope;
  const shopId = isStr ? maybeOptions?.shop_id : monthOrOptions?.shop_id;
  const signal = isStr ? maybeOptions?.signal : monthOrOptions?.signal;
  const qs = new URLSearchParams();
  if (month) qs.set("month", month);
  if (scope === "all") qs.set("scope", "all");
  if (shopId !== undefined && shopId !== null && shopId !== "") {
    qs.set("shop_id", String(shopId));
  }
  const query = qs.toString();
  return {
    path: query ? `${basePath}?${query}` : basePath,
    signal,
  };
};

/** Lists active workers in scope and monthly duty schedules for the active shop. */
export const getSchedules = (monthOrOptions = {}, maybeOptions = {}) => {
  const { path, signal } = scheduleQueryPath(
    "/schedules",
    monthOrOptions,
    maybeOptions
  );
  return apiRequest(path, { signal });
};

/** Bulk upserts and deletes monthly duty schedule cells in the active shop. */
export const bulkUpdateSchedules = (payload) =>
  apiRequest("/schedules/bulk", {
    method: "PUT",
    body: payload,
  });

/** Lists the signed-in user's own duty schedules for the active shop. */
export const getMySchedules = (monthOrOptions = {}, maybeOptions = {}) => {
  const { path, signal } = scheduleQueryPath(
    "/schedules/mine",
    monthOrOptions,
    maybeOptions
  );
  return apiRequest(path, { signal });
};

/** Lists the signed-in user's attendance across all shops plus open shift in active shop. */
export const getMyAttendance = ({ from, to, signal } = {}) => {
  const qs = new URLSearchParams();
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  const query = qs.toString();
  return apiRequest(query ? `/attendance/mine?${query}` : "/attendance/mine", {
    signal,
  });
};

/** Lists active workers and today's/open attendance shifts for the shop Time Clock kiosk. */
export const getTimeClock = ({ signal } = {}) =>
  apiRequest("/attendance/kiosk", { signal });

/** Clocks a worker in for today in the active shop (optional `user_id` for kiosk). */
export const clockIn = (payload) =>
  apiRequest("/attendance/clock-in", {
    method: "POST",
    body: payload && typeof payload === "object" ? payload : {},
  });

/** Clocks a worker out of their open shift in the active shop (optional `user_id` for kiosk). */
export const clockOut = (payload) =>
  apiRequest("/attendance/clock-out", {
    method: "POST",
    body: payload && typeof payload === "object" ? payload : {},
  });

/** Lists attendance logs and daily fold-split data for the active or accessible shops (manager+). */
export const getAttendance = ({
  from,
  to,
  user_id,
  scope,
  shop_id,
  signal,
} = {}) => {
  const qs = new URLSearchParams();
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  if (user_id !== undefined && user_id !== null && user_id !== "") {
    qs.set("user_id", String(user_id));
  }
  if (scope === "all") qs.set("scope", "all");
  if (shop_id !== undefined && shop_id !== null && shop_id !== "") {
    qs.set("shop_id", String(shop_id));
  }
  const query = qs.toString();
  return apiRequest(query ? `/attendance?${query}` : "/attendance", { signal });
};

/** Creates an attendance entry in the active or target accessible shop (manager+). */
export const createAttendance = (entry) =>
  apiRequest("/attendance", { method: "POST", body: entry });

/** Updates an attendance entry in the active or target accessible shop (manager+). */
export const updateAttendance = (id, updates) =>
  apiRequest(`/attendance/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: updates,
  });

/** Soft-deletes an attendance entry in the active or target accessible shop with an optional reason. */
export const deleteAttendance = (id, reason, shopId) => {
  const body = optionalDeleteReason(reason);
  const query =
    shopId !== undefined && shopId !== null && shopId !== ""
      ? `?shop_id=${encodeURIComponent(shopId)}`
      : "";
  return apiRequest(`/attendance/${encodeURIComponent(id)}${query}`, {
    method: "DELETE",
    ...(body ? { body } : {}),
  });
};

/**
 * Lists payroll adjustments (cash advances, shortages, bonuses, deductions)
 * for the active shop (manager+).
 *
 * @param {{ user_id?: number|string, settled?: string, from?: string, to?: string, signal?: AbortSignal }} [params]
 */
export const getPayrollAdjustments = ({
  user_id,
  settled,
  from,
  to,
  signal,
} = {}) => {
  const qs = new URLSearchParams();
  if (user_id !== undefined && user_id !== null && user_id !== "") {
    qs.set("user_id", String(user_id));
  }
  if (settled && settled !== "all") qs.set("settled", settled);
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  const query = qs.toString();
  return apiRequest(
    query ? `/payroll/adjustments?${query}` : "/payroll/adjustments",
    { signal }
  );
};

/** Creates a payroll adjustment or cash advance in the active shop (manager+). */
export const createPayrollAdjustment = (payload) =>
  apiRequest("/payroll/adjustments", { method: "POST", body: payload });

/** Soft-deletes an unsettled payroll adjustment in the active shop with an optional reason. */
export const deletePayrollAdjustment = (id, reason) => {
  const body = optionalDeleteReason(reason);
  return apiRequest(`/payroll/adjustments/${encodeURIComponent(id)}`, {
    method: "DELETE",
    ...(body ? { body } : {}),
  });
};

/** Computes a live payslip preview for a worker and date range (manager+). */
export const previewPayslip = (payload) =>
  apiRequest("/payroll/payslips/preview", { method: "POST", body: payload });

/**
 * Lists payslips for the active shop (manager+).
 *
 * @param {{ user_id?: number|string, status?: string, from?: string, to?: string, signal?: AbortSignal }} [params]
 */
export const getPayslips = ({ user_id, status, from, to, signal } = {}) => {
  const qs = new URLSearchParams();
  if (user_id !== undefined && user_id !== null && user_id !== "") {
    qs.set("user_id", String(user_id));
  }
  if (status && status !== "all") qs.set("status", status);
  if (from) qs.set("from", from);
  if (to) qs.set("to", to);
  const query = qs.toString();
  return apiRequest(query ? `/payroll/payslips?${query}` : "/payroll/payslips", {
    signal,
  });
};

/** Fetches a single payslip and its attached adjustments in the active shop (manager+). */
export const getPayslipById = (id, { signal } = {}) =>
  apiRequest(`/payroll/payslips/${encodeURIComponent(id)}`, { signal });

/** Creates a draft payslip in the active shop (manager+). */
export const createPayslip = (payload) =>
  apiRequest("/payroll/payslips", { method: "POST", body: payload });

/** Transitions a payslip to `finalized` or `paid`, optionally posting net pay to Expenses. */
export const updatePayslipStatus = (id, payload) =>
  apiRequest(`/payroll/payslips/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    body: payload,
  });

/** Soft-deletes a draft payslip in the active shop with an optional reason. */
export const deletePayslip = (id, reason) => {
  const body = optionalDeleteReason(reason);
  return apiRequest(`/payroll/payslips/${encodeURIComponent(id)}`, {
    method: "DELETE",
    ...(body ? { body } : {}),
  });
};

/** Lists finalized and paid payslips for the signed-in user across all shops. */
export const getMyPayslips = ({ signal } = {}) =>
  apiRequest("/payroll/payslips/mine", { signal });

// ───────────────────── Commissions ─────────────────────

/** Lists all non-deleted commission types for the active shop. */
export const getCommissionTypes = ({ signal } = {}) =>
  apiRequest("/payroll/commissions", { signal });

/** Creates a new commission type in the active shop. */
export const createCommissionType = (payload) =>
  apiRequest("/payroll/commissions", { method: "POST", body: payload });

/** Updates a commission type (including `is_active` toggle) in the active shop. */
export const updateCommissionType = (id, payload) =>
  apiRequest(`/payroll/commissions/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: payload,
  });

/** Soft-deletes a commission type in the active shop with an optional reason. */
export const deleteCommissionType = (id, reason) => {
  const body = optionalDeleteReason(reason);
  return apiRequest(`/payroll/commissions/${encodeURIComponent(id)}`, {
    method: "DELETE",
    ...(body ? { body } : {}),
  });
};
