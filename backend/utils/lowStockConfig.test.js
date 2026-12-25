import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET ??= "a".repeat(40);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(40);
process.env.NODE_ENV ??= "test";

const {
  DEFAULT_LOW_STOCK_CONFIG,
  normalizeLowStockConfig,
  validateLowStockConfig,
  validateBulkLowStockItems,
} = await import("./lowStockConfig.js");
const { readProfile, mergeProfile, EDITABLE } = await import("./shopProfile.js");

describe("lowStockConfig normalization & validation", () => {
  test("normalizes null/invalid payloads to defaults", () => {
    assert.deepEqual(normalizeLowStockConfig(null), {
      enabled: true,
      default_threshold: 5,
      reminder_interval_hours: 5,
      include_out_of_stock: true,
      notify_roles: ["super_admin", "manager", "worker"],
      smart_new_items: true,
    });
    assert.deepEqual(
      normalizeLowStockConfig({
        enabled: false,
        default_threshold: -2,
        reminder_interval_hours: 999,
        notify_roles: ["manager", "bogus", "manager"],
      }),
      {
        enabled: false,
        default_threshold: DEFAULT_LOW_STOCK_CONFIG.default_threshold,
        reminder_interval_hours: DEFAULT_LOW_STOCK_CONFIG.reminder_interval_hours,
        include_out_of_stock: true,
        notify_roles: ["manager"],
        smart_new_items: true,
      }
    );
  });

  test("validateLowStockConfig accepts valid settings and rejects invalid fields", () => {
    const ok = validateLowStockConfig({
      enabled: true,
      default_threshold: 10,
      reminder_interval_hours: 2.5,
      include_out_of_stock: false,
      notify_roles: ["super_admin", "manager", "manager"],
      smart_new_items: false,
    });
    assert.equal(ok.error, null);
    assert.deepEqual(ok.config, {
      enabled: true,
      default_threshold: 10,
      reminder_interval_hours: 2.5,
      include_out_of_stock: false,
      notify_roles: ["super_admin", "manager"],
      smart_new_items: false,
    });

    assert.ok(validateLowStockConfig({ enabled: "yes" }).error);
    assert.ok(validateLowStockConfig({ default_threshold: -1 }).error);
    assert.ok(validateLowStockConfig({ default_threshold: 1.5 }).error);
    assert.ok(validateLowStockConfig({ reminder_interval_hours: 0.1 }).error);
    assert.ok(validateLowStockConfig({ reminder_interval_hours: 200 }).error);
    assert.ok(validateLowStockConfig({ notify_roles: ["cashier"] }).error);
  });

  test("validateBulkLowStockItems validates array, ids, booleans, and nullable thresholds", () => {
    const ok = validateBulkLowStockItems([
      { id: 1, low_stock_notify: false, low_stock_threshold: null },
      { id: 2, low_stock_notify: true, low_stock_threshold: 20 },
      { id: 3, low_stock_notify: true, low_stock_threshold: "" },
    ]);
    assert.equal(ok.error, null);
    assert.deepEqual(ok.items, [
      { id: 1, low_stock_notify: false, low_stock_threshold: null },
      { id: 2, low_stock_notify: true, low_stock_threshold: 20 },
      { id: 3, low_stock_notify: true, low_stock_threshold: null },
    ]);

    assert.ok(validateBulkLowStockItems([]).error);
    assert.ok(
      validateBulkLowStockItems([
        { id: 1, low_stock_notify: true, low_stock_threshold: null },
        { id: 1, low_stock_notify: false, low_stock_threshold: null },
      ]).error
    );
    assert.ok(
      validateBulkLowStockItems([
        { id: 1, low_stock_notify: "no", low_stock_threshold: null },
      ]).error
    );
    assert.ok(
      validateBulkLowStockItems([
        { id: 1, low_stock_notify: true, low_stock_threshold: -5 },
      ]).error
    );
  });

  test("shopProfile EDITABLE, readProfile, and mergeProfile preserve & update low_stock_config", () => {
    assert.equal(EDITABLE.includes("low_stock_config"), true);

    const before = {
      name: "Spincredible",
      address_line: null,
      contact_number: null,
      logo_url: null,
      receipt_footer: null,
      receipt_paper_width_mm: 58,
      invoice_prefix: "INV-",
      offline_config: { enabled: true },
      low_stock_config: {
        enabled: true,
        default_threshold: 8,
        reminder_interval_hours: 4,
        include_out_of_stock: true,
        notify_roles: ["manager"],
        smart_new_items: true,
      },
    };

    // Omitting low_stock_config preserves existing value
    const { profile: untouched, error: err1 } = readProfile({ name: "Spincredible 2" });
    assert.equal(err1, undefined);
    const mergedUntouched = mergeProfile(before, { name: "Spincredible 2" }, untouched, "Spincredible 2");
    assert.deepEqual(mergedUntouched.low_stock_config, before.low_stock_config);

    // Providing a valid low_stock_config replaces it cleanly
    const nextCfg = {
      enabled: true,
      default_threshold: 12,
      reminder_interval_hours: 6,
      include_out_of_stock: false,
      notify_roles: ["super_admin", "manager"],
      smart_new_items: false,
    };
    const { profile: updated, error: err2 } = readProfile({ low_stock_config: nextCfg });
    assert.equal(err2, undefined);
    const mergedUpdated = mergeProfile(before, { low_stock_config: nextCfg }, updated, before.name);
    assert.deepEqual(mergedUpdated.low_stock_config, nextCfg);

    // Invalid config returns error
    assert.ok(readProfile({ low_stock_config: { reminder_interval_hours: 0 } }).error);
  });
});
