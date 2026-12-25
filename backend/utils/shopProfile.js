// utils/shopProfile.js
//
// Validating a shop's receipt profile, and the one warning editing it can
// produce.
//
// Extracted from adminShopsController when ticket 09 added a second way in. The
// super admin edits any shop through /api/admin/shops/:id and a manager edits
// their own through /api/shop-profile; the two accepting different things is the
// failure mode, and the manager path is the one that would be forgotten.

import { sql } from "../config/db.js";
import {
  normalizeLowStockConfig,
  validateLowStockConfig,
} from "./lowStockConfig.js";

/** Postgres unique_violation — a duplicate slug is the caller's problem, not a 500. */
export const UNIQUE_VIOLATION = "23505";

/**
 * The Postgres error code, whether the driver threw it directly or wrapped it.
 *
 * A failing statement inside sql.transaction([...]) does not always surface the
 * same shape as a failing standalone query, and a duplicate slug answered with a
 * 500 would be indistinguishable from a real fault.
 */
export const pgCode = (error) => error?.code ?? error?.sourceError?.code ?? null;

/**
 * The receipt profile, plus the name. Everything a PUT is allowed to touch.
 *
 * `logo_url` is on the list because it is still a column and still the fallback
 * a shop prints when it has uploaded no image. It is no longer editable from any
 * form — the logo moves through the blob endpoints — but a caller that sends it
 * is honoured, and the audit diff has to be able to see it change.
 *
 * `slug` and `is_active` are absent deliberately, and unreachable structurally:
 * neither appears in any UPDATE either caller builds.
 */
export const EDITABLE = [
  "name",
  "address_line",
  "contact_number",
  "logo_url",
  "receipt_footer",
  "receipt_paper_width_mm",
  "invoice_prefix",
  "offline_config",
  "low_stock_config",
];

/** Default per-shop offline mode configuration (ADR-006). */
export const DEFAULT_OFFLINE_CONFIG = Object.freeze({
  enabled: true,
  invoice_prefix_override: null,
  excluded_item_ids: Object.freeze([]),
  excluded_service_ids: Object.freeze([]),
  pinned_item_ids: Object.freeze([]),
  pinned_service_ids: Object.freeze([]),
});

const OFFLINE_ID_FIELDS = [
  "excluded_item_ids",
  "excluded_service_ids",
  "pinned_item_ids",
  "pinned_service_ids",
];

const cloneDefaultOfflineConfig = () => ({
  enabled: DEFAULT_OFFLINE_CONFIG.enabled,
  invoice_prefix_override: DEFAULT_OFFLINE_CONFIG.invoice_prefix_override,
  excluded_item_ids: [],
  excluded_service_ids: [],
  pinned_item_ids: [],
  pinned_service_ids: [],
});

const dedupePositiveInts = (values) => {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  for (const v of values) {
    if (typeof v === "number" && Number.isInteger(v) && v > 0) {
      seen.add(v);
    }
  }
  return [...seen];
};

/** Safely normalizes any stored or partial `offline_config` into a full object. */
export const normalizeOfflineConfig = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return cloneDefaultOfflineConfig();
  }

  let prefixOverride = null;
  if (typeof raw.invoice_prefix_override === "string") {
    const trimmed = raw.invoice_prefix_override.trim();
    prefixOverride = trimmed === "" ? null : trimmed.slice(0, 10);
  }

  const normalized = {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_OFFLINE_CONFIG.enabled,
    invoice_prefix_override: prefixOverride,
  };

  for (const field of OFFLINE_ID_FIELDS) {
    normalized[field] = dedupePositiveInts(raw[field]);
  }

  return normalized;
};

/**
 * Validates `offline_config` from an API payload.
 * Returns `{ config, error: null }` on success or `{ error }` on 400.
 */
export const validateOfflineConfig = (raw) => {
  if (raw === undefined || raw === null) {
    return { config: cloneDefaultOfflineConfig(), error: null };
  }

  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "Offline config must be an object" };
  }

  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") {
    return { error: "Offline enabled flag must be a boolean" };
  }
  const enabled = raw.enabled ?? DEFAULT_OFFLINE_CONFIG.enabled;

  let prefixOverride = null;
  if (raw.invoice_prefix_override !== undefined && raw.invoice_prefix_override !== null) {
    if (typeof raw.invoice_prefix_override !== "string") {
      return { error: "Offline invoice prefix must be a string or null" };
    }
    const trimmed = raw.invoice_prefix_override.trim();
    if (trimmed.length > 10) {
      return { error: "Offline invoice prefix must be 10 characters or fewer" };
    }
    prefixOverride = trimmed === "" ? null : trimmed;
  }

  const config = {
    enabled,
    invoice_prefix_override: prefixOverride,
  };

  for (const field of OFFLINE_ID_FIELDS) {
    const value = raw[field];
    if (value === undefined) {
      config[field] = [];
      continue;
    }
    if (!Array.isArray(value)) {
      return { error: `${field} must be an array of positive integers` };
    }
    for (const id of value) {
      if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
        return { error: `${field} must contain only positive integers` };
      }
    }
    config[field] = [...new Set(value)];
  }

  return { config, error: null };
};

/** Trimmed text, or null for absent/blank — the shape the nullable columns want. */
export const text = (value) => {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed === "" ? null : trimmed;
};

/**
 * Validates the receipt profile and returns it, or a message explaining the
 * refusal.
 */
export const readProfile = (body) => {
  const paperWidth =
    body.receipt_paper_width_mm === undefined || body.receipt_paper_width_mm === null
      ? null
      : Number(body.receipt_paper_width_mm);

  if (paperWidth !== null && (!Number.isInteger(paperWidth) || paperWidth < 20 || paperWidth > 210)) {
    // 58mm and 80mm are the two thermal rolls in the wild; the range is wide
    // enough not to argue with anybody's printer and narrow enough to catch a
    // value typed in inches or points.
    return { error: "Receipt width must be a whole number of millimetres between 20 and 210" };
  }

  const prefix = text(body.invoice_prefix);
  if (prefix !== null && prefix.length > 10) {
    return { error: "Invoice prefix must be 10 characters or fewer" };
  }

  let offlineConfig = null;
  if (body.offline_config !== undefined) {
    const { error: offlineError, config } = validateOfflineConfig(body.offline_config);
    if (offlineError) return { error: offlineError };
    offlineConfig = config;
  }

  let lowStockConfig = null;
  if (body.low_stock_config !== undefined) {
    const { error: lowStockError, config } = validateLowStockConfig(body.low_stock_config);
    if (lowStockError) return { error: lowStockError };
    lowStockConfig = config;
  }

  return {
    profile: {
      address_line: text(body.address_line),
      contact_number: text(body.contact_number),
      logo_url: text(body.logo_url),
      receipt_footer: text(body.receipt_footer),
      receipt_paper_width_mm: paperWidth,
      invoice_prefix: prefix,
      offline_config: offlineConfig,
      low_stock_config: lowStockConfig,
    },
  };
};

/**
 * Merges a validated profile onto the row it is replacing.
 *
 * Absent means "leave it", which is why every field is resolved against
 * `before` rather than overwritten with a null the caller never sent. A form
 * that submits four fields must not blank the other three.
 */
export const mergeProfile = (before, body, profile, name) => {
  const beforeOffline = normalizeOfflineConfig(before.offline_config);
  const nextOffline =
    body.offline_config === undefined ||
    JSON.stringify(beforeOffline) === JSON.stringify(profile.offline_config)
      ? before.offline_config ?? beforeOffline
      : profile.offline_config;

  const beforeLowStock = normalizeLowStockConfig(before.low_stock_config);
  const nextLowStock =
    body.low_stock_config === undefined ||
    JSON.stringify(beforeLowStock) === JSON.stringify(profile.low_stock_config)
      ? before.low_stock_config ?? beforeLowStock
      : profile.low_stock_config;

  return {
    name,
    address_line: body.address_line === undefined ? before.address_line : profile.address_line,
    contact_number:
      body.contact_number === undefined ? before.contact_number : profile.contact_number,
    logo_url: body.logo_url === undefined ? before.logo_url : profile.logo_url,
    receipt_footer:
      body.receipt_footer === undefined ? before.receipt_footer : profile.receipt_footer,
    receipt_paper_width_mm: profile.receipt_paper_width_mm ?? before.receipt_paper_width_mm,
    invoice_prefix: profile.invoice_prefix ?? before.invoice_prefix,
    offline_config: nextOffline,
    low_stock_config: nextLowStock,
  };
};

/** Whether this shop has ever taken a sale, in either table. */
export const hasSales = async (shopId) => {
  const [row] = await sql`
    SELECT (EXISTS (SELECT 1 FROM open_sales   WHERE shop_id = ${shopId})
         OR EXISTS (SELECT 1 FROM closed_sales WHERE shop_id = ${shopId})) AS any_sales
  `;
  return Boolean(row?.any_sales);
};

/**
 * The sentence a changed invoice prefix earns, or null.
 *
 * Numbering does not reset — ticket 02 decoupled invoice_seq from the displayed
 * string precisely so it could not — but receipts either side of the change look
 * unrelated, and only this shop's own history shows it. Surfaced as a field
 * rather than a refusal: it is a real decision an owner is allowed to make, and
 * both edit surfaces put the sentence in front of them.
 */
export const prefixWarning = async (shopId, before, next) => {
  if (next.invoice_prefix === before.invoice_prefix) return null;
  if (!(await hasSales(shopId))) return null;

  return (
    "This shop already has sales. Existing invoice numbers keep their old prefix, " +
    "so receipts before and after this change will look unrelated. Numbering itself " +
    "does not restart."
  );
};
