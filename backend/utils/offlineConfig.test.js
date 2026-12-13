import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  DEFAULT_OFFLINE_CONFIG,
  EDITABLE,
  mergeProfile,
  normalizeOfflineConfig,
  readProfile,
  validateOfflineConfig,
} from "./shopProfile.js";

describe("DEFAULT_OFFLINE_CONFIG & EDITABLE", () => {
  it("exposes the ADR-006 default config and includes offline_config in EDITABLE", () => {
    assert.deepEqual(DEFAULT_OFFLINE_CONFIG, {
      enabled: true,
      invoice_prefix_override: null,
      excluded_item_ids: [],
      excluded_service_ids: [],
      pinned_item_ids: [],
      pinned_service_ids: [],
    });
    assert.equal(EDITABLE.includes("offline_config"), true);
  });
});

describe("normalizeOfflineConfig", () => {
  it("returns a fresh default clone when input is missing or malformed", () => {
    for (const bad of [undefined, null, "nope", 42, []]) {
      const result = normalizeOfflineConfig(bad);
      assert.deepEqual(result, DEFAULT_OFFLINE_CONFIG);
      assert.notEqual(result.excluded_item_ids, DEFAULT_OFFLINE_CONFIG.excluded_item_ids);
    }
  });

  it("sanitizes fields, trims/caps prefix, and dedupes positive integers", () => {
    const result = normalizeOfflineConfig({
      enabled: false,
      invoice_prefix_override: "  OFF-  ",
      excluded_item_ids: [3, 3, -1, 0, "4", 5],
      excluded_service_ids: [2, 1, 2],
      pinned_item_ids: null,
      pinned_service_ids: [7, 1.5, 7],
    });

    assert.deepEqual(result, {
      enabled: false,
      invoice_prefix_override: "OFF-",
      excluded_item_ids: [3, 5],
      excluded_service_ids: [2, 1],
      pinned_item_ids: [],
      pinned_service_ids: [7],
    });
  });

  it("is idempotent over arbitrary inputs", () => {
    fc.assert(
      fc.property(fc.anything(), (raw) => {
        const once = normalizeOfflineConfig(raw);
        const twice = normalizeOfflineConfig(once);
        assert.deepEqual(twice, once);
      })
    );
  });
});

describe("validateOfflineConfig", () => {
  it("accepts null/undefined as default config", () => {
    assert.deepEqual(validateOfflineConfig(undefined), {
      config: DEFAULT_OFFLINE_CONFIG,
      error: null,
    });
    assert.deepEqual(validateOfflineConfig(null), {
      config: DEFAULT_OFFLINE_CONFIG,
      error: null,
    });
  });

  it("trims invoice_prefix_override, converts blank to null, and dedupes ID arrays", () => {
    const blankRes = validateOfflineConfig({
      enabled: false,
      invoice_prefix_override: "   ",
      excluded_item_ids: [4, 2, 4],
      pinned_service_ids: [9, 9],
    });
    assert.equal(blankRes.error, null);
    assert.deepEqual(blankRes.config, {
      enabled: false,
      invoice_prefix_override: null,
      excluded_item_ids: [4, 2],
      excluded_service_ids: [],
      pinned_item_ids: [],
      pinned_service_ids: [9],
    });

    const trimmedRes = validateOfflineConfig({
      enabled: true,
      invoice_prefix_override: "  OFF-  ",
    });
    assert.equal(trimmedRes.error, null);
    assert.equal(trimmedRes.config.invoice_prefix_override, "OFF-");
  });

  it("rejects non-object values", () => {
    for (const bad of ["abc", 123, true, []]) {
      const res = validateOfflineConfig(bad);
      assert.ok(res.error);
    }
  });

  it("rejects non-boolean enabled", () => {
    for (const bad of ["true", 1, 0, null]) {
      const res = validateOfflineConfig({ enabled: bad });
      assert.ok(res.error);
    }
  });

  it("rejects non-string or >10 char invoice_prefix_override", () => {
    assert.ok(validateOfflineConfig({ invoice_prefix_override: 123 }).error);
    assert.ok(validateOfflineConfig({ invoice_prefix_override: "12345678901" }).error);
    assert.equal(validateOfflineConfig({ invoice_prefix_override: " 1234567890 " }).error, null);
  });

  it("rejects invalid ID arrays or non-positive-integer elements", () => {
    for (const field of [
      "excluded_item_ids",
      "excluded_service_ids",
      "pinned_item_ids",
      "pinned_service_ids",
    ]) {
      assert.ok(validateOfflineConfig({ [field]: "1" }).error);
      assert.ok(validateOfflineConfig({ [field]: [0] }).error);
      assert.ok(validateOfflineConfig({ [field]: [-2] }).error);
      assert.ok(validateOfflineConfig({ [field]: [1.5] }).error);
      assert.ok(validateOfflineConfig({ [field]: ["1"] }).error);
      assert.ok(validateOfflineConfig({ [field]: [null] }).error);
    }
  });

  it("validates arbitrary well-formed offline configs (fast-check)", () => {
    const idArr = fc.array(fc.integer({ min: 1, max: 100_000 }), { maxLength: 10 });
    const prefix = fc.oneof(
      fc.constant(null),
      fc.string({ minLength: 0, maxLength: 10 }).map((s) => `  ${s}  `)
    );

    fc.assert(
      fc.property(
        fc.record({
          enabled: fc.boolean(),
          invoice_prefix_override: prefix,
          excluded_item_ids: idArr,
          excluded_service_ids: idArr,
          pinned_item_ids: idArr,
          pinned_service_ids: idArr,
        }),
        (payload) => {
          const { config, error } = validateOfflineConfig(payload);
          assert.equal(error, null);
          assert.equal(config.enabled, payload.enabled);
          if (config.invoice_prefix_override !== null) {
            assert.ok(config.invoice_prefix_override.length >= 1);
            assert.ok(config.invoice_prefix_override.length <= 10);
          }
          for (const field of [
            "excluded_item_ids",
            "excluded_service_ids",
            "pinned_item_ids",
            "pinned_service_ids",
          ]) {
            assert.deepEqual(config[field], [...new Set(payload[field])]);
          }
        }
      )
    );
  });
});

describe("readProfile & mergeProfile with offline_config", () => {
  const beforeRow = {
    name: "Branch A",
    address_line: "123 Main",
    contact_number: "0917",
    logo_url: null,
    receipt_footer: "Thanks",
    receipt_paper_width_mm: 58,
    invoice_prefix: "INV-",
    offline_config: {
      enabled: true,
      invoice_prefix_override: "OFF-",
      excluded_item_ids: [2],
      excluded_service_ids: [],
      pinned_item_ids: [1],
      pinned_service_ids: [],
    },
  };

  it("preserves before.offline_config when omitted from PUT body", () => {
    const body = { name: "Branch A Renamed" };
    const { error, profile } = readProfile(body);
    assert.equal(error, undefined);

    const next = mergeProfile(beforeRow, body, profile, "Branch A Renamed");
    assert.equal(next.offline_config, beforeRow.offline_config);
  });

  it("updates offline_config when provided and valid", () => {
    const body = {
      offline_config: {
        enabled: false,
        invoice_prefix_override: "BAK-",
        excluded_item_ids: [5, 5],
        excluded_service_ids: [1],
        pinned_item_ids: [],
        pinned_service_ids: [2],
      },
    };
    const { error, profile } = readProfile(body);
    assert.equal(error, undefined);

    const next = mergeProfile(beforeRow, body, profile, beforeRow.name);
    assert.deepEqual(next.offline_config, {
      enabled: false,
      invoice_prefix_override: "BAK-",
      excluded_item_ids: [5],
      excluded_service_ids: [1],
      pinned_item_ids: [],
      pinned_service_ids: [2],
    });
  });

  it("returns validation error from readProfile on invalid offline_config", () => {
    const { error } = readProfile({
      offline_config: { invoice_prefix_override: "TOO-LONG-PREFIX" },
    });
    assert.ok(error);
  });
});
