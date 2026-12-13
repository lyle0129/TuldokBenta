import { INVOICE_PREFIX } from "./invoiceNumber";

export const OFFLINE_CATALOG_UPDATED_EVENT = "tuldokbenta:offline-catalog-updated";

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

const cloneDefaults = () => ({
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

/**
 * Normalizes any raw/partial/missing `offline_config` (including pre-v2 cached
 * snapshots where the field is absent) into the canonical 6-key structure.
 */
export const normalizeOfflineConfig = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return cloneDefaults();
  }

  let prefixOverride = null;
  if (typeof raw.invoice_prefix_override === "string") {
    const trimmed = raw.invoice_prefix_override.trim();
    prefixOverride = trimmed === "" ? null : trimmed.slice(0, 10);
  }

  const normalized = {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : true,
    invoice_prefix_override: prefixOverride,
  };

  for (const field of OFFLINE_ID_FIELDS) {
    normalized[field] = dedupePositiveInts(raw[field]);
  }

  return normalized;
};

/** Effective invoice prefix for offline receipts. */
export const effectiveOfflinePrefix = (shop, offlineConfig) => {
  const cfg = normalizeOfflineConfig(offlineConfig ?? shop?.offline_config);
  return cfg.invoice_prefix_override || shop?.invoice_prefix || INVOICE_PREFIX;
};

const filterAndPin = (rows, excludedIds, pinnedIds) => {
  const list = Array.isArray(rows) ? rows : [];
  const excluded = new Set(excludedIds);
  const visible = list.filter((row) => row && !excluded.has(row.id));

  if (!pinnedIds.length) return visible;

  const byId = new Map(visible.map((row) => [row.id, row]));
  const pinnedSet = new Set();
  const pinned = [];

  for (const id of pinnedIds) {
    const row = byId.get(id);
    if (row && !pinnedSet.has(id)) {
      pinnedSet.add(id);
      pinned.push(row);
    }
  }

  const rest = visible.filter((row) => !pinnedSet.has(row.id));
  return [...pinned, ...rest];
};

/**
 * Applies `offline_config` client-side:
 * - removes `excluded_item_ids` / `excluded_service_ids`
 * - floats `pinned_item_ids` / `pinned_service_ids` to the top in pinned order
 * - ignores missing/deleted IDs harmlessly
 */
export const applyOfflineCatalogConfig = (
  inventory = [],
  services = [],
  rawConfig = null
) => {
  const offlineConfig = normalizeOfflineConfig(rawConfig);
  return {
    inventory: filterAndPin(
      inventory,
      offlineConfig.excluded_item_ids,
      offlineConfig.pinned_item_ids
    ),
    services: filterAndPin(
      services,
      offlineConfig.excluded_service_ids,
      offlineConfig.pinned_service_ids
    ),
    offlineConfig,
  };
};

/** Toggles an ID inside `pinnedKey` (and removes it from `excludedKey` when pinning). */
export const toggleOfflineId = (rawConfig, targetKey, oppositeKey, id) => {
  const cfg = normalizeOfflineConfig(rawConfig);
  const exists = cfg[targetKey].includes(id);
  const nextTarget = exists
    ? cfg[targetKey].filter((x) => x !== id)
    : [...cfg[targetKey], id];
  const nextOpposite = exists
    ? cfg[oppositeKey]
    : cfg[oppositeKey].filter((x) => x !== id);

  return {
    ...cfg,
    [targetKey]: nextTarget,
    [oppositeKey]: nextOpposite,
  };
};

/** Notifies mounted `useOfflineCatalog` hooks that a shop's snapshot changed. */
export const dispatchOfflineCatalogUpdated = (shopId) => {
  if (typeof window === "undefined" || typeof CustomEvent !== "function") return;
  window.dispatchEvent(
    new CustomEvent(OFFLINE_CATALOG_UPDATED_EVENT, { detail: { shopId } })
  );
};
