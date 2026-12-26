import { parsePositiveIntId } from "./workforce.js";

/**
 * Pure validators, normalizers, and calculation helpers for the generic,
 * per-shop, triggerable Commission Engine.
 */

export const VALID_SPLIT_MODES = Object.freeze([
  "even_on_duty",
  "proportional_day_fraction",
  "manual",
]);

export const VALID_CALC_MODES = Object.freeze([
  "per_unit_rate",
  "fixed_amount",
]);

export const MAX_COMMISSION_NAME_LENGTH = 100;
export const MAX_COMMISSION_CODE_LENGTH = 50;
export const MAX_UNIT_LABEL_LENGTH = 40;
export const MAX_COMMISSION_RATE = 99999999.99;
export const MAX_COMMISSION_UNITS = 1000;
export const MAX_COMMISSION_OVERRIDE = 999999.99;

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

export const round2 = (n) => {
  const rounded = Math.round(Number(n) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
};

const parseStrictNumber = (raw) => {
  if (
    raw === null ||
    raw === undefined ||
    typeof raw === "boolean" ||
    typeof raw === "object"
  ) {
    return null;
  }
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

/**
 * Generates a stable lowercase snake_case slug code from a commission name.
 */
export function slugifyCommissionCode(name) {
  if (typeof name !== "string") return "";
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_COMMISSION_CODE_LENGTH);
  return slug;
}

const VALID_CODE_RE = /^[a-z0-9][a-z0-9_]*$/;

/**
 * Parses JSONB/object safely into a plain object, returning `{}` otherwise.
 */
export function parseJsonObject(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Parses JSONB/array safely into an array, returning `[]` otherwise.
 */
export function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Validates `POST /api/payroll/commissions` payload.
 */
export function validateCommissionTypeCreate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Commission type payload must be an object");
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > MAX_COMMISSION_NAME_LENGTH) {
    throw badRequest(
      `name must be between 1 and ${MAX_COMMISSION_NAME_LENGTH} characters`
    );
  }

  let code;
  if (body.code !== undefined && body.code !== null && String(body.code).trim() !== "") {
    code = String(body.code).trim().toLowerCase();
    if (code.length > MAX_COMMISSION_CODE_LENGTH || !VALID_CODE_RE.test(code)) {
      throw badRequest(
        "code must contain only lowercase letters, numbers, and underscores"
      );
    }
  } else {
    code = slugifyCommissionCode(name);
    if (!code) {
      throw badRequest("Could not derive a valid code from name");
    }
  }

  let unitLabel = "unit";
  if (body.unit_label !== undefined && body.unit_label !== null) {
    if (typeof body.unit_label !== "string") {
      throw badRequest("unit_label must be a string");
    }
    const trimmed = body.unit_label.trim();
    if (!trimmed || trimmed.length > MAX_UNIT_LABEL_LENGTH) {
      throw badRequest(
        `unit_label must be between 1 and ${MAX_UNIT_LABEL_LENGTH} characters`
      );
    }
    unitLabel = trimmed;
  }

  let defaultRate = 0;
  if (body.default_rate !== undefined && body.default_rate !== null && body.default_rate !== "") {
    const n = parseStrictNumber(body.default_rate);
    if (n === null || n < 0 || n > MAX_COMMISSION_RATE) {
      throw badRequest("default_rate must be a valid number 0 or greater");
    }
    defaultRate = round2(n);
  }

  const splitMode =
    body.split_mode === undefined || body.split_mode === null || body.split_mode === ""
      ? "even_on_duty"
      : String(body.split_mode);
  if (!VALID_SPLIT_MODES.includes(splitMode)) {
    throw badRequest(
      `split_mode must be one of: ${VALID_SPLIT_MODES.join(", ")}`
    );
  }

  let isActive = true;
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== "boolean") {
      throw badRequest("is_active must be a boolean");
    }
    isActive = body.is_active;
  }

  return {
    code,
    name,
    unit_label: unitLabel,
    default_rate: defaultRate,
    split_mode: splitMode,
    is_active: isActive,
  };
}

/**
 * Validates `PUT /api/payroll/commissions/:id` payload.
 */
export function validateCommissionTypeUpdate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Commission type payload must be an object");
  }

  const patch = {};

  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > MAX_COMMISSION_NAME_LENGTH) {
      throw badRequest(
        `name must be between 1 and ${MAX_COMMISSION_NAME_LENGTH} characters`
      );
    }
    patch.name = name;
  }

  if (body.unit_label !== undefined) {
    if (typeof body.unit_label !== "string") {
      throw badRequest("unit_label must be a string");
    }
    const trimmed = body.unit_label.trim();
    if (!trimmed || trimmed.length > MAX_UNIT_LABEL_LENGTH) {
      throw badRequest(
        `unit_label must be between 1 and ${MAX_UNIT_LABEL_LENGTH} characters`
      );
    }
    patch.unit_label = trimmed;
  }

  if (body.default_rate !== undefined) {
    const n = parseStrictNumber(body.default_rate);
    if (n === null || n < 0 || n > MAX_COMMISSION_RATE) {
      throw badRequest("default_rate must be a valid number 0 or greater");
    }
    patch.default_rate = round2(n);
  }

  if (body.split_mode !== undefined) {
    const splitMode = String(body.split_mode);
    if (!VALID_SPLIT_MODES.includes(splitMode)) {
      throw badRequest(
        `split_mode must be one of: ${VALID_SPLIT_MODES.join(", ")}`
      );
    }
    patch.split_mode = splitMode;
  }

  if (body.is_active !== undefined) {
    if (typeof body.is_active !== "boolean") {
      throw badRequest("is_active must be a boolean");
    }
    patch.is_active = body.is_active;
  }

  if (Object.keys(patch).length === 0) {
    throw badRequest("No valid commission fields provided to update");
  }

  return patch;
}

/**
 * Validates `services.commissions` payload array:
 * `[{ commission_type_id, units_per_qty, is_enabled }]`.
 */
export function validateServiceCommissions(rawList) {
  if (!Array.isArray(rawList)) {
    return { ok: false, message: "commissions must be an array" };
  }

  const byTypeId = new Map();
  for (const entry of rawList) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return { ok: false, message: "Each commission entry must be an object" };
    }
    const typeId = parsePositiveIntId(entry.commission_type_id);
    if (!typeId) {
      return {
        ok: false,
        message: "Each commission entry must have a valid commission_type_id",
      };
    }

    const isEnabled =
      entry.is_enabled === undefined ? true : Boolean(entry.is_enabled);
    if (entry.is_enabled !== undefined && typeof entry.is_enabled !== "boolean") {
      return {
        ok: false,
        message: "is_enabled must be a boolean",
      };
    }

    const units = parseStrictNumber(entry.units_per_qty);
    if (isEnabled) {
      if (units === null || units <= 0 || units > MAX_COMMISSION_UNITS) {
        return {
          ok: false,
          message: `units_per_qty must be greater than 0 and at most ${MAX_COMMISSION_UNITS}`,
        };
      }
    } else if (units !== null && (units < 0 || units > MAX_COMMISSION_UNITS)) {
      return {
        ok: false,
        message: `units_per_qty must be between 0 and ${MAX_COMMISSION_UNITS}`,
      };
    }

    byTypeId.set(typeId, {
      commission_type_id: typeId,
      units_per_qty: units !== null && units > 0 ? round2(units) : 1,
      is_enabled: isEnabled,
    });
  }

  return { ok: true, value: [...byTypeId.values()] };
}

/**
 * Validates `worker_pay_profiles.commission_rates` payload array:
 * `[{ commission_type_id, rate, is_enabled }]` where `rate: null` inherits `default_rate`.
 */
export function validateWorkerCommissionRates(rawList) {
  if (!Array.isArray(rawList)) {
    return { ok: false, message: "commission_rates must be an array" };
  }

  const byTypeId = new Map();
  for (const entry of rawList) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return {
        ok: false,
        message: "Each commission rate entry must be an object",
      };
    }
    const typeId = parsePositiveIntId(entry.commission_type_id);
    if (!typeId) {
      return {
        ok: false,
        message: "Each commission rate must have a valid commission_type_id",
      };
    }

    if (entry.is_enabled !== undefined && typeof entry.is_enabled !== "boolean") {
      return { ok: false, message: "is_enabled must be a boolean" };
    }
    const isEnabled = entry.is_enabled === undefined ? true : entry.is_enabled;

    let rate = null;
    if (entry.rate !== undefined && entry.rate !== null && entry.rate !== "") {
      const n = parseStrictNumber(entry.rate);
      if (n === null || n < 0 || n > MAX_COMMISSION_RATE) {
        return {
          ok: false,
          message: "Commission rate must be 0 or greater",
        };
      }
      rate = round2(n);
    }

    byTypeId.set(typeId, {
      commission_type_id: typeId,
      rate,
      is_enabled: isEnabled,
    });
  }

  return { ok: true, value: [...byTypeId.values()] };
}

/**
 * Validates `attendance_logs.commission_overrides` object map:
 * `{ [code]: number | null }`. Null / empty entries are omitted.
 */
export function validateCommissionOverrides(raw) {
  if (raw === undefined) return undefined;
  if (raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw badRequest("commission_overrides must be an object");
  }

  const out = {};
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const code = String(rawKey).trim().toLowerCase();
    if (!code || code.length > MAX_COMMISSION_CODE_LENGTH || !VALID_CODE_RE.test(code)) {
      throw badRequest(`Invalid commission override key: ${rawKey}`);
    }
    if (rawValue === null || rawValue === undefined || rawValue === "") {
      continue;
    }
    const n = parseStrictNumber(rawValue);
    if (n === null || n < 0 || n > MAX_COMMISSION_OVERRIDE) {
      throw badRequest(
        `commission_overrides.${code} must be between 0 and ${MAX_COMMISSION_OVERRIDE}`
      );
    }
    out[code] = round2(n);
  }
  return out;
}

/**
 * Formats a `commission_types` DB row into a clean response object.
 */
export function formatCommissionTypeRow(row) {
  return {
    id: row.id !== undefined && row.id !== null ? Number(row.id) : null,
    shop_id:
      row.shop_id !== undefined && row.shop_id !== null
        ? Number(row.shop_id)
        : null,
    code: String(row.code),
    name: String(row.name),
    unit_label: row.unit_label ?? "unit",
    default_rate: round2(Number(row.default_rate ?? 0)),
    split_mode: row.split_mode ?? "even_on_duty",
    calc_mode: row.calc_mode ?? "per_unit_rate",
    is_active: row.is_active === undefined ? true : Boolean(row.is_active),
    sort_order: Number(row.sort_order ?? 0),
    service_count:
      row.service_count === undefined || row.service_count === null
        ? 0
        : Number(row.service_count),
    item_count:
      row.item_count === undefined || row.item_count === null
        ? 0
        : Number(row.item_count),
    created_by:
      row.created_by === undefined || row.created_by === null
        ? null
        : Number(row.created_by),
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
  };
}

/**
 * Virtual `'fold'` descriptor used when legacy callers or unit tests omit
 * `commissionTypes`.
 */
export function synthesizeFallbackFoldType(legacyFoldRate = 0) {
  return {
    id: null,
    code: "fold",
    name: "Fold",
    unit_label: "fold",
    default_rate: round2(Number(legacyFoldRate) || 0),
    split_mode: "even_on_duty",
    is_active: true,
    sort_order: 1,
  };
}

/**
 * Resolves effective commission rate & eligibility per active commission type
 * for a single worker.
 */
export function resolveEffectiveWorkerRates(
  commissionTypes = [],
  workerRatesRows = [],
  legacyFoldRate = 0
) {
  const byTypeId = new Map();
  const byCode = new Map();
  for (const row of Array.isArray(workerRatesRows) ? workerRatesRows : []) {
    if (!row) continue;
    if (row.commission_type_id !== undefined && row.commission_type_id !== null) {
      byTypeId.set(Number(row.commission_type_id), row);
    }
    if (row.code) {
      byCode.set(String(row.code), row);
    }
  }

  return (Array.isArray(commissionTypes) ? commissionTypes : [])
    .filter((t) => t && t.is_active !== false)
    .map((t) => {
      const code = String(t.code);
      const override =
        (t.id !== null && t.id !== undefined ? byTypeId.get(Number(t.id)) : null) ??
        byCode.get(code) ??
        null;

      const calcMode = t.calc_mode ?? "per_unit_rate";
      const isFixedAmount = calcMode === "fixed_amount";
      const defaultRate = isFixedAmount ? 1 : round2(Number(t.default_rate ?? 0));
      const fallbackRate =
        !isFixedAmount &&
        code === "fold" &&
        defaultRate === 0 &&
        Number(legacyFoldRate) > 0
          ? round2(Number(legacyFoldRate))
          : defaultRate;

      const hasCustomRate =
        !isFixedAmount &&
        override !== null &&
        override.rate !== null &&
        override.rate !== undefined &&
        Number.isFinite(Number(override.rate));

      const rate = isFixedAmount
        ? 1
        : hasCustomRate
          ? round2(Number(override.rate))
          : fallbackRate;
      const isEnabled =
        override === null || override.is_enabled === undefined
          ? true
          : Boolean(override.is_enabled);

      return {
        commission_type_id:
          t.id !== undefined && t.id !== null ? Number(t.id) : null,
        code,
        name: String(t.name),
        unit_label: t.unit_label ?? (isFixedAmount ? "₱" : "unit"),
        split_mode: t.split_mode ?? "even_on_duty",
        calc_mode: calcMode,
        default_rate: defaultRate,
        custom_rate: hasCustomRate ? rate : null,
        rate,
        is_enabled: isEnabled,
      };
    });
}

/**
 * Aggregates daily units per active non-manual commission type across sale rows.
 * - `serviceCommissionMap` maps `service_name -> Map<code, units_per_qty>` for `per_unit_rate` types.
 * - `itemCommissionMap` maps `item_name -> commission_amount` (₱) for `fixed_amount` types.
 *   Only paid inventory lines (`!line.is_freebie && Number(line.price) > 0`) earn item commissions.
 * Returns `Map<workDate, Map<code, units_or_pesos>>`.
 */
export function computeSaleCommissions(
  saleRows = [],
  serviceCommissionMap = new Map(),
  activeTypes = [],
  itemCommissionMap = new Map()
) {
  const pooledTypes = (Array.isArray(activeTypes) ? activeTypes : []).filter(
    (t) => t && t.is_active !== false && t.split_mode !== "manual"
  );
  const serviceTypes = pooledTypes.filter(
    (t) => (t.calc_mode ?? "per_unit_rate") !== "fixed_amount"
  );
  const itemTypes = pooledTypes.filter(
    (t) => (t.calc_mode ?? "per_unit_rate") === "fixed_amount"
  );

  const unitsByDate = new Map();
  if (serviceTypes.length === 0 && itemTypes.length === 0) return unitsByDate;

  for (const row of saleRows) {
    const workDate =
      typeof row?.work_date === "string"
        ? row.work_date.slice(0, 10)
        : row?.work_date instanceof Date
          ? row.work_date.toISOString().slice(0, 10)
          : "";
    if (!workDate) continue;

    const items = parseJsonArray(row.items);
    if (items.length === 0) continue;

    let dateMap = unitsByDate.get(workDate);

    for (const line of items) {
      if (!line) continue;
      const qty = Number(line.qty) || 1;
      if (!Number.isFinite(qty) || qty <= 0) continue;

      if (line.type === "service" && serviceTypes.length > 0) {
        const lineCommissions =
          line.commissions && typeof line.commissions === "object"
            ? line.commissions
            : null;
        const serviceMap = serviceCommissionMap.get(line.service_name) ?? null;

        for (const ct of serviceTypes) {
          const code = String(ct.code);

          let perUnit = 0;
          const snapshotVal = Number(lineCommissions?.[code]);
          if (Number.isFinite(snapshotVal) && snapshotVal > 0) {
            perUnit = snapshotVal;
          } else if (code === "fold") {
            const legacyVal = Number(line.fold_count);
            if (Number.isFinite(legacyVal) && legacyVal > 0) {
              perUnit = legacyVal;
            } else {
              perUnit = Number(serviceMap?.get(code) ?? 0);
            }
          } else {
            perUnit = Number(serviceMap?.get(code) ?? 0);
          }

          if (!Number.isFinite(perUnit) || perUnit <= 0) continue;

          if (!dateMap) {
            dateMap = new Map();
            unitsByDate.set(workDate, dateMap);
          }
          dateMap.set(code, round2((dateMap.get(code) ?? 0) + perUnit * qty));
        }
        continue;
      }

      if (
        itemTypes.length > 0 &&
        line.type !== "service" &&
        line.item_name &&
        !line.is_freebie &&
        Number(line.price) > 0
      ) {
        const snapshotAmount = Number(line.commission_amount);
        const perItemAmount =
          Number.isFinite(snapshotAmount) && snapshotAmount > 0
            ? snapshotAmount
            : Number(itemCommissionMap.get(line.item_name) ?? 0);

        if (!Number.isFinite(perItemAmount) || perItemAmount <= 0) continue;

        if (!dateMap) {
          dateMap = new Map();
          unitsByDate.set(workDate, dateMap);
        }
        for (const ct of itemTypes) {
          const code = String(ct.code);
          dateMap.set(
            code,
            round2((dateMap.get(code) ?? 0) + perItemAmount * qty)
          );
        }
      }
    }
  }

  return unitsByDate;
}

const readBucket = (source, key) => {
  if (!source) return 0;
  const raw = source instanceof Map ? source.get(key) : source[key];
  const n = Number(raw ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Resolves a worker row's explicit override value for a commission `code`,
 * falling back to legacy `fold_share_override` when `code === "fold"`.
 */
export function resolveRowCommissionOverride(row, code) {
  const safeOverrides = parseJsonObject(row?.commission_overrides);
  const raw =
    safeOverrides[code] !== undefined &&
    safeOverrides[code] !== null &&
    safeOverrides[code] !== ""
      ? Number(safeOverrides[code])
      : code === "fold" &&
          row?.fold_share_override !== null &&
          row?.fold_share_override !== undefined &&
          row?.fold_share_override !== ""
        ? Number(row.fold_share_override)
        : null;
  return raw !== null && Number.isFinite(raw) ? round2(raw) : null;
}

const incrementMapCount = (outer, key, code, delta = 1) => {
  let inner = outer.get(key);
  if (!inner) {
    inner = new Map();
    outer.set(key, inner);
  }
  inner.set(code, (inner.get(code) ?? 0) + delta);
};

const addMapRound2 = (outer, key, code, delta) => {
  let inner = outer.get(key);
  if (!inner) {
    inner = new Map();
    outer.set(key, inner);
  }
  inner.set(code, round2((inner.get(code) ?? 0) + delta));
};

/**
 * Single-pass pool builder for remainder-splitting commission overrides across
 * a day's (or shop+day's) attendance logs.
 *
 * Accepts `activeTypes` as either an array of commission types or a resolver
 * function `(row) => commissionTypes[]` for multi-shop queries.
 */
export function buildDailyCommissionPools(
  logRows = [],
  activeTypes = [],
  {
    getDisabledCodes = () => [],
    getGroupKey = (row) => String(row?.work_date ?? "").slice(0, 10),
  } = {}
) {
  const onDutyCountByKey = new Map();
  const overriddenFoldsByKey = new Map();
  const nonOverriddenFoldsOnDutyByKey = new Map();
  const eligibleOnDutyByKeyCode = new Map();
  const eligibleFractionByKeyCode = new Map();
  const overriddenUnitsByKeyCode = new Map();
  const nonOverriddenOnDutyByKeyCode = new Map();
  const nonOverriddenFractionByKeyCode = new Map();

  for (const row of Array.isArray(logRows) ? logRows : []) {
    if (!row || (row.deleted_at !== null && row.deleted_at !== undefined)) {
      continue;
    }
    const key = getGroupKey(row);
    const frac = Number(row.day_fraction);
    const isOnDuty = Number.isFinite(frac) && frac > 0;

    // Legacy fold-only fallback tracking
    const foldOverride = resolveRowCommissionOverride(row, "fold");
    if (foldOverride !== null) {
      overriddenFoldsByKey.set(
        key,
        round2((overriddenFoldsByKey.get(key) ?? 0) + foldOverride)
      );
    }
    if (isOnDuty) {
      onDutyCountByKey.set(key, (onDutyCountByKey.get(key) ?? 0) + 1);
      if (foldOverride === null) {
        nonOverriddenFoldsOnDutyByKey.set(
          key,
          (nonOverriddenFoldsOnDutyByKey.get(key) ?? 0) + 1
        );
      }
    }

    const rowTypes =
      typeof activeTypes === "function" ? activeTypes(row) : activeTypes;
    if (!Array.isArray(rowTypes) || rowTypes.length === 0) continue;

    const disabledCodes = new Set(getDisabledCodes(row));
    for (const ct of rowTypes) {
      if (!ct || ct.is_active === false) continue;
      const code = String(ct.code);
      const override = resolveRowCommissionOverride(row, code);
      const hasOverride = override !== null;

      if (hasOverride) {
        addMapRound2(overriddenUnitsByKeyCode, key, code, override);
      }

      if (isOnDuty && !disabledCodes.has(code)) {
        incrementMapCount(eligibleOnDutyByKeyCode, key, code, 1);
        addMapRound2(eligibleFractionByKeyCode, key, code, frac);
        if (!hasOverride) {
          incrementMapCount(nonOverriddenOnDutyByKeyCode, key, code, 1);
          addMapRound2(nonOverriddenFractionByKeyCode, key, code, frac);
        }
      }
    }
  }

  return {
    onDutyCountByKey,
    overriddenFoldsByKey,
    nonOverriddenFoldsOnDutyByKey,
    eligibleOnDutyByKeyCode,
    eligibleFractionByKeyCode,
    overriddenUnitsByKeyCode,
    nonOverriddenOnDutyByKeyCode,
    nonOverriddenFractionByKeyCode,
  };
}

/**
 * Computes itemized daily commission splits, overrides, and earnings for one
 * worker on one date. When remainder-pool arguments are supplied, explicit
 * overrides are subtracted from `shopDayUnits` and the remaining pool is split
 * among non-overridden eligible on-duty workers.
 */
export function computeDailyCommissionSplits({
  activeTypes = [],
  shopDayUnitsByCode = null,
  eligibleOnDutyByCode = null,
  eligibleDayFractionSumByCode = null,
  overriddenUnitsByCode = null,
  nonOverriddenOnDutyByCode = null,
  nonOverriddenDayFractionSumByCode = null,
  dayFraction = 0,
  workerRatesByCode = new Map(),
  overrides = {},
  legacyFoldOverride = null,
} = {}) {
  const safeOverrides = parseJsonObject(overrides);
  const fraction = Number(dayFraction) || 0;
  const commissions = [];
  let totalCommissionSum = 0;

  let foldResult = {
    shop_day_folds: 0,
    on_duty_count: 0,
    auto_fold_share: 0,
    effective_fold_share: 0,
    fold_commission: 0,
  };

  for (const t of Array.isArray(activeTypes) ? activeTypes : []) {
    if (!t || t.is_active === false) continue;
    const code = String(t.code);
    const workerRate =
      workerRatesByCode instanceof Map
        ? workerRatesByCode.get(code)
        : workerRatesByCode?.[code];

    const isEnabled =
      workerRate === undefined || workerRate === null || workerRate.is_enabled === undefined
        ? true
        : Boolean(workerRate.is_enabled);
    const calcMode = t.calc_mode ?? "per_unit_rate";
    const isFixedAmount = calcMode === "fixed_amount";
    const rate = isFixedAmount
      ? 1
      : round2(Number(workerRate?.rate ?? t.default_rate ?? 0));
    const splitMode = t.split_mode ?? "even_on_duty";

    const shopDayUnits = round2(readBucket(shopDayUnitsByCode, code));
    const eligibleCount = readBucket(eligibleOnDutyByCode, code);
    const eligibleFractionSum = readBucket(eligibleDayFractionSumByCode, code);
    const overriddenSum = overriddenUnitsByCode
      ? round2(readBucket(overriddenUnitsByCode, code))
      : 0;
    const nonOverriddenCount = nonOverriddenOnDutyByCode
      ? readBucket(nonOverriddenOnDutyByCode, code)
      : eligibleCount;
    const nonOverriddenFractionSum = nonOverriddenDayFractionSumByCode
      ? readBucket(nonOverriddenDayFractionSumByCode, code)
      : eligibleFractionSum;
    const remainingPool = round2(Math.max(0, shopDayUnits - overriddenSum));

    const rawOverride =
      safeOverrides[code] !== undefined && safeOverrides[code] !== null && safeOverrides[code] !== ""
        ? Number(safeOverrides[code])
        : code === "fold" &&
            legacyFoldOverride !== null &&
            legacyFoldOverride !== undefined &&
            legacyFoldOverride !== ""
          ? Number(legacyFoldOverride)
          : null;

    const hasOverride = rawOverride !== null && Number.isFinite(rawOverride);
    const override = hasOverride ? round2(rawOverride) : null;

    let autoShare = 0;
    if (isEnabled && fraction > 0 && splitMode !== "manual") {
      if (hasOverride) {
        if (splitMode === "proportional_day_fraction") {
          autoShare =
            eligibleFractionSum > 0
              ? round2((shopDayUnits * fraction) / eligibleFractionSum)
              : 0;
        } else {
          autoShare =
            eligibleCount > 0 ? round2(shopDayUnits / eligibleCount) : 0;
        }
      } else if (splitMode === "proportional_day_fraction") {
        autoShare =
          nonOverriddenFractionSum > 0
            ? round2((remainingPool * fraction) / nonOverriddenFractionSum)
            : 0;
      } else {
        autoShare =
          nonOverriddenCount > 0
            ? round2(remainingPool / nonOverriddenCount)
            : 0;
      }
    }

    const effectiveUnits = hasOverride ? override : autoShare;
    const amount = isFixedAmount
      ? round2(effectiveUnits)
      : round2(effectiveUnits * rate);

    totalCommissionSum += amount;

    const entry = {
      commission_type_id:
        t.id !== undefined && t.id !== null ? Number(t.id) : null,
      code,
      name: String(t.name),
      unit_label: t.unit_label ?? (isFixedAmount ? "₱" : "unit"),
      split_mode: splitMode,
      calc_mode: calcMode,
      shop_day_units: shopDayUnits,
      eligible_count: eligibleCount,
      auto_share: autoShare,
      override,
      effective_units: effectiveUnits,
      rate,
      amount,
      is_enabled: isEnabled,
    };
    commissions.push(entry);

    if (code === "fold") {
      foldResult = {
        shop_day_folds: shopDayUnits,
        on_duty_count: eligibleCount,
        auto_fold_share: autoShare,
        effective_fold_share: effectiveUnits,
        fold_commission: amount,
      };
    }
  }

  return {
    commissions,
    total_commission: round2(totalCommissionSum),
    fold: foldResult,
  };
}
