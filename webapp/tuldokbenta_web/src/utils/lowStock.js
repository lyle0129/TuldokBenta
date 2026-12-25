// utils/lowStock.js
// Pure helpers for the configurable per-shop & per-item low-stock alert engine.
import { readJSON, writeJSON } from "./storage";

export const ALLOWED_NOTIFY_ROLES = Object.freeze([
  "super_admin",
  "manager",
  "worker",
]);

export const REMINDER_PRESET_HOURS = Object.freeze([1, 2, 5, 8, 12, 24]);

export const DEFAULT_LOW_STOCK_CONFIG = Object.freeze({
  enabled: true,
  default_threshold: 5,
  reminder_interval_hours: 5,
  include_out_of_stock: true,
  notify_roles: Object.freeze(["super_admin", "manager", "worker"]),
  smart_new_items: true,
});

const HOUR_MS = 3600 * 1000;
const round2 = (n) => Math.round(n * 100) / 100;

export const normalizeLowStockConfig = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ...DEFAULT_LOW_STOCK_CONFIG,
      notify_roles: [...DEFAULT_LOW_STOCK_CONFIG.notify_roles],
    };
  }

  const rawThreshold = Number(raw.default_threshold);
  const defaultThreshold =
    Number.isInteger(rawThreshold) && rawThreshold >= 0 && rawThreshold <= 100000
      ? rawThreshold
      : DEFAULT_LOW_STOCK_CONFIG.default_threshold;

  const rawInterval = Number(raw.reminder_interval_hours);
  const reminderIntervalHours =
    Number.isFinite(rawInterval) && rawInterval >= 0.25 && rawInterval <= 168
      ? round2(rawInterval)
      : DEFAULT_LOW_STOCK_CONFIG.reminder_interval_hours;

  const validRoles = new Set(ALLOWED_NOTIFY_ROLES);
  const notifyRoles = Array.isArray(raw.notify_roles)
    ? Array.from(
        new Set(
          raw.notify_roles.filter(
            (role) => typeof role === "string" && validRoles.has(role)
          )
        )
      )
    : [...DEFAULT_LOW_STOCK_CONFIG.notify_roles];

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
    notify_roles: notifyRoles,
    smart_new_items:
      typeof raw.smart_new_items === "boolean"
        ? raw.smart_new_items
        : DEFAULT_LOW_STOCK_CONFIG.smart_new_items,
  };
};

export const effectiveLowStockThreshold = (item, rawConfig) => {
  const config = normalizeLowStockConfig(rawConfig);
  if (
    item?.low_stock_threshold !== null &&
    item?.low_stock_threshold !== undefined &&
    item?.low_stock_threshold !== ""
  ) {
    const parsed = Number(item.low_stock_threshold);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return config.default_threshold;
};

/**
 * Classifies an item as "ignored" | "out_of_stock" | "low_stock" | "ok".
 */
export const getItemStockStatus = (item, rawConfig) => {
  if (item?.low_stock_notify === false) return "ignored";
  const stock = Number(item?.stock) || 0;
  if (stock <= 0) return "out_of_stock";
  const threshold = effectiveLowStockThreshold(item, rawConfig);
  if (stock <= threshold) return "low_stock";
  return "ok";
};

const sortByStockThenName = (a, b) => {
  const stockDiff = (Number(a.stock) || 0) - (Number(b.stock) || 0);
  if (stockDiff !== 0) return stockDiff;
  return (a.item_name || "").localeCompare(b.item_name || "");
};

/**
 * Evaluates inventory against shop low-stock config and returns flagged items.
 */
export const getLowStockAlerts = (inventory = [], rawConfig) => {
  const config = normalizeLowStockConfig(rawConfig);
  const outOfStock = [];
  const lowStock = [];

  for (const item of inventory) {
    const status = getItemStockStatus(item, config);
    if (status === "out_of_stock" && config.include_out_of_stock) {
      outOfStock.push({
        ...item,
        _stockStatus: "out_of_stock",
        _threshold: effectiveLowStockThreshold(item, config),
      });
    } else if (status === "low_stock") {
      lowStock.push({
        ...item,
        _stockStatus: "low_stock",
        _threshold: effectiveLowStockThreshold(item, config),
      });
    }
  }

  outOfStock.sort(sortByStockThenName);
  lowStock.sort(sortByStockThenName);

  return {
    config,
    outOfStock,
    lowStock,
    all: [...outOfStock, ...lowStock],
  };
};

/**
 * Decides whether the floating low-stock popup should be visible right now.
 */
export const shouldShowLowStockPopup = ({
  alerts,
  config,
  userRole,
  state,
  nowMs = Date.now(),
}) => {
  const normalized = normalizeLowStockConfig(config);
  if (!normalized.enabled) return false;
  if (!userRole || !normalized.notify_roles.includes(userRole)) return false;
  if (!alerts?.all || alerts.all.length === 0) return false;

  if (state?.snoozeUntil && nowMs < Number(state.snoozeUntil)) {
    return false;
  }

  if (!state?.dismissedAt) return true;

  const elapsedMs = nowMs - Number(state.dismissedAt);
  if (elapsedMs >= normalized.reminder_interval_hours * HOUR_MS) {
    return true;
  }

  if (normalized.smart_new_items) {
    const dismissedIds = new Set(
      Array.isArray(state.dismissedIds) ? state.dismissedIds.map(Number) : []
    );
    if (alerts.all.some((item) => !dismissedIds.has(Number(item.id)))) {
      return true;
    }
  }

  return false;
};

export const lowStockPopupKey = (shopId) => `tb_low_stock_dismissed_${shopId}`;

export const readLowStockPopupState = (shopId) => {
  if (!shopId) return null;
  const parsed = readJSON(lowStockPopupKey(shopId), null);
  return parsed && typeof parsed === "object" ? parsed : null;
};

export const writeLowStockPopupState = (shopId, state) => {
  if (!shopId) return false;
  return writeJSON(lowStockPopupKey(shopId), state);
};
