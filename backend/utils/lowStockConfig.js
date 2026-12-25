// utils/lowStockConfig.js
// Pure validation and normalization helpers for the configurable low-stock engine.

export const ALLOWED_NOTIFY_ROLES = Object.freeze([
  "super_admin",
  "manager",
  "worker",
]);

export const MAX_LOW_STOCK_THRESHOLD = 100000;
export const MIN_REMINDER_HOURS = 0.25;
export const MAX_REMINDER_HOURS = 168;
export const MAX_BULK_LOW_STOCK_ITEMS = 1000;

export const DEFAULT_LOW_STOCK_CONFIG = Object.freeze({
  enabled: true,
  default_threshold: 5,
  reminder_interval_hours: 5,
  include_out_of_stock: true,
  notify_roles: Object.freeze(["super_admin", "manager", "worker"]),
  smart_new_items: true,
});

const cloneDefaultLowStockConfig = () => ({
  enabled: DEFAULT_LOW_STOCK_CONFIG.enabled,
  default_threshold: DEFAULT_LOW_STOCK_CONFIG.default_threshold,
  reminder_interval_hours: DEFAULT_LOW_STOCK_CONFIG.reminder_interval_hours,
  include_out_of_stock: DEFAULT_LOW_STOCK_CONFIG.include_out_of_stock,
  notify_roles: [...DEFAULT_LOW_STOCK_CONFIG.notify_roles],
  smart_new_items: DEFAULT_LOW_STOCK_CONFIG.smart_new_items,
});

const round2 = (n) => Math.round(n * 100) / 100;

const parseRoleList = (raw) => {
  if (!Array.isArray(raw)) return [...DEFAULT_LOW_STOCK_CONFIG.notify_roles];
  const valid = new Set(ALLOWED_NOTIFY_ROLES);
  const seen = new Set();
  for (const role of raw) {
    if (typeof role === "string" && valid.has(role)) {
      seen.add(role);
    }
  }
  return Array.from(seen);
};

/**
 * Safely normalizes any stored or partial `low_stock_config` into a complete object.
 */
export const normalizeLowStockConfig = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return cloneDefaultLowStockConfig();
  }

  const rawThreshold = Number(raw.default_threshold);
  const defaultThreshold =
    Number.isInteger(rawThreshold) &&
    rawThreshold >= 0 &&
    rawThreshold <= MAX_LOW_STOCK_THRESHOLD
      ? rawThreshold
      : DEFAULT_LOW_STOCK_CONFIG.default_threshold;

  const rawInterval = Number(raw.reminder_interval_hours);
  const reminderIntervalHours =
    Number.isFinite(rawInterval) &&
    rawInterval >= MIN_REMINDER_HOURS &&
    rawInterval <= MAX_REMINDER_HOURS
      ? round2(rawInterval)
      : DEFAULT_LOW_STOCK_CONFIG.reminder_interval_hours;

  return {
    enabled:
      typeof raw.enabled === "boolean"
        ? raw.enabled
        : DEFAULT_LOW_STOCK_CONFIG.enabled,
    default_threshold: defaultThreshold,
    reminder_interval_hours: reminderIntervalHours,
    include_out_of_stock:
      typeof raw.include_out_of_stock === "boolean"
        ? raw.include_out_of_stock
        : DEFAULT_LOW_STOCK_CONFIG.include_out_of_stock,
    notify_roles:
      raw.notify_roles === undefined
        ? [...DEFAULT_LOW_STOCK_CONFIG.notify_roles]
        : parseRoleList(raw.notify_roles),
    smart_new_items:
      typeof raw.smart_new_items === "boolean"
        ? raw.smart_new_items
        : DEFAULT_LOW_STOCK_CONFIG.smart_new_items,
  };
};

/**
 * Validates `low_stock_config` from an API payload.
 * Returns `{ config, error: null }` on success or `{ error }` on 400.
 */
export const validateLowStockConfig = (raw) => {
  if (raw === undefined || raw === null) {
    return { config: cloneDefaultLowStockConfig(), error: null };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "Low-stock config must be an object" };
  }

  for (const key of ["enabled", "include_out_of_stock", "smart_new_items"]) {
    if (raw[key] !== undefined && typeof raw[key] !== "boolean") {
      return { error: `${key} must be a boolean` };
    }
  }

  let defaultThreshold = DEFAULT_LOW_STOCK_CONFIG.default_threshold;
  if (raw.default_threshold !== undefined) {
    const n = Number(raw.default_threshold);
    if (
      typeof raw.default_threshold === "boolean" ||
      raw.default_threshold === "" ||
      !Number.isInteger(n) ||
      n < 0 ||
      n > MAX_LOW_STOCK_THRESHOLD
    ) {
      return {
        error: `default_threshold must be a whole number between 0 and ${MAX_LOW_STOCK_THRESHOLD}`,
      };
    }
    defaultThreshold = n;
  }

  let reminderIntervalHours = DEFAULT_LOW_STOCK_CONFIG.reminder_interval_hours;
  if (raw.reminder_interval_hours !== undefined) {
    const n = Number(raw.reminder_interval_hours);
    if (
      typeof raw.reminder_interval_hours === "boolean" ||
      raw.reminder_interval_hours === "" ||
      !Number.isFinite(n) ||
      n < MIN_REMINDER_HOURS ||
      n > MAX_REMINDER_HOURS
    ) {
      return {
        error: `reminder_interval_hours must be a number between ${MIN_REMINDER_HOURS} and ${MAX_REMINDER_HOURS}`,
      };
    }
    reminderIntervalHours = round2(n);
  }

  let notifyRoles = [...DEFAULT_LOW_STOCK_CONFIG.notify_roles];
  if (raw.notify_roles !== undefined) {
    if (!Array.isArray(raw.notify_roles)) {
      return { error: "notify_roles must be an array of roles" };
    }
    const valid = new Set(ALLOWED_NOTIFY_ROLES);
    const seen = new Set();
    for (const role of raw.notify_roles) {
      if (typeof role !== "string" || !valid.has(role)) {
        return {
          error: `notify_roles must only contain: ${ALLOWED_NOTIFY_ROLES.join(", ")}`,
        };
      }
      seen.add(role);
    }
    notifyRoles = Array.from(seen);
  }

  return {
    config: {
      enabled: raw.enabled ?? DEFAULT_LOW_STOCK_CONFIG.enabled,
      default_threshold: defaultThreshold,
      reminder_interval_hours: reminderIntervalHours,
      include_out_of_stock:
        raw.include_out_of_stock ??
        DEFAULT_LOW_STOCK_CONFIG.include_out_of_stock,
      notify_roles: notifyRoles,
      smart_new_items:
        raw.smart_new_items ?? DEFAULT_LOW_STOCK_CONFIG.smart_new_items,
    },
    error: null,
  };
};

/**
 * Validates a bulk per-item low-stock settings update payload.
 */
export const validateBulkLowStockItems = (items) => {
  if (!Array.isArray(items) || items.length === 0) {
    return { error: "items must be a non-empty array" };
  }
  if (items.length > MAX_BULK_LOW_STOCK_ITEMS) {
    return {
      error: `Cannot update more than ${MAX_BULK_LOW_STOCK_ITEMS} items at once`,
    };
  }

  const normalized = [];
  const seen = new Set();

  for (const entry of items) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { error: "Each item must be an object" };
    }
    const id = Number(entry.id);
    if (!Number.isInteger(id) || id <= 0) {
      return { error: "Each item must have a valid positive integer id" };
    }
    if (seen.has(id)) {
      return { error: `Duplicate item id ${id} in payload` };
    }
    seen.add(id);

    if (typeof entry.low_stock_notify !== "boolean") {
      return { error: "low_stock_notify must be a boolean" };
    }

    let threshold = null;
    if (
      entry.low_stock_threshold !== undefined &&
      entry.low_stock_threshold !== null &&
      entry.low_stock_threshold !== ""
    ) {
      const n = Number(entry.low_stock_threshold);
      if (
        typeof entry.low_stock_threshold === "boolean" ||
        !Number.isInteger(n) ||
        n < 0 ||
        n > MAX_LOW_STOCK_THRESHOLD
      ) {
        return {
          error: `low_stock_threshold must be null or a whole number between 0 and ${MAX_LOW_STOCK_THRESHOLD}`,
        };
      }
      threshold = n;
    }

    normalized.push({
      id,
      low_stock_notify: entry.low_stock_notify,
      low_stock_threshold: threshold,
    });
  }

  return { items: normalized, error: null };
};
