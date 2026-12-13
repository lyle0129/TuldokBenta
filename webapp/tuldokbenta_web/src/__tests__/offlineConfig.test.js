import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fc from "fast-check";
import {
  DEFAULT_OFFLINE_CONFIG,
  OFFLINE_CATALOG_UPDATED_EVENT,
  applyOfflineCatalogConfig,
  effectiveOfflinePrefix,
  normalizeOfflineConfig,
  toggleOfflineId,
} from "../utils/offlineConfig";
import { offlineCatalogKey, readJSON } from "../utils/storage";
import { refreshOfflineCatalog } from "../hooks/useOfflineCatalogSync";

const apiRequestMock = vi.fn();
vi.mock("../api", () => ({
  apiRequest: (...args) => apiRequestMock(...args),
}));

beforeEach(() => {
  localStorage.clear();
  apiRequestMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("offlineConfig utilities", () => {
  it("normalizes missing or pre-v2 configs to DEFAULT_OFFLINE_CONFIG", () => {
    expect(normalizeOfflineConfig(null)).toEqual(DEFAULT_OFFLINE_CONFIG);
    expect(normalizeOfflineConfig(undefined)).toEqual(DEFAULT_OFFLINE_CONFIG);
    expect(normalizeOfflineConfig({})).toEqual(DEFAULT_OFFLINE_CONFIG);
  });

  it("normalizeOfflineConfig is idempotent over arbitrary inputs", () => {
    fc.assert(
      fc.property(fc.anything(), (raw) => {
        const once = normalizeOfflineConfig(raw);
        const twice = normalizeOfflineConfig(once);
        expect(twice).toEqual(once);
      })
    );
  });

  it("computes effectiveOfflinePrefix with override > shop prefix > INV-", () => {
    expect(effectiveOfflinePrefix(null, null)).toBe("INV-");
    expect(effectiveOfflinePrefix({ invoice_prefix: "SPN-" }, null)).toBe("SPN-");
    expect(
      effectiveOfflinePrefix(
        { invoice_prefix: "SPN-" },
        { invoice_prefix_override: "OFF-" }
      )
    ).toBe("OFF-");
    expect(
      effectiveOfflinePrefix(
        { invoice_prefix: "SPN-" },
        { invoice_prefix_override: "   " }
      )
    ).toBe("SPN-");
  });

  it("excludes items/services, floats pinned ones in order, and ignores deleted IDs", () => {
    const inventory = [
      { id: 1, item_name: "A" },
      { id: 2, item_name: "B" },
      { id: 3, item_name: "C" },
      { id: 4, item_name: "D" },
    ];
    const services = [
      { id: 10, service_name: "Wash" },
      { id: 20, service_name: "Dry" },
      { id: 30, service_name: "Fold" },
    ];

    const applied = applyOfflineCatalogConfig(inventory, services, {
      enabled: true,
      invoice_prefix_override: null,
      excluded_item_ids: [2, 999],
      excluded_service_ids: [20],
      pinned_item_ids: [4, 999, 1],
      pinned_service_ids: [30, 888],
    });

    expect(applied.inventory.map((i) => i.id)).toEqual([4, 1, 3]);
    expect(applied.services.map((s) => s.id)).toEqual([30, 10]);
  });

  it("toggleOfflineId keeps pinned and excluded mutually exclusive", () => {
    let cfg = normalizeOfflineConfig(null);
    cfg = toggleOfflineId(cfg, "pinned_item_ids", "excluded_item_ids", 5);
    expect(cfg.pinned_item_ids).toEqual([5]);
    expect(cfg.excluded_item_ids).toEqual([]);

    // Excluding item 5 removes it from pinned_item_ids
    cfg = toggleOfflineId(cfg, "excluded_item_ids", "pinned_item_ids", 5);
    expect(cfg.pinned_item_ids).toEqual([]);
    expect(cfg.excluded_item_ids).toEqual([5]);

    // Toggling again removes it from excluded_item_ids
    cfg = toggleOfflineId(cfg, "excluded_item_ids", "pinned_item_ids", 5);
    expect(cfg.excluded_item_ids).toEqual([]);
  });
});

describe("refreshOfflineCatalog", () => {
  it("fetches catalog & profile, caches under offlineCatalogKey(shopId), and dispatches event", async () => {
    const inventory = [{ id: 1, item_name: "Detergent", price: 15, stock: 5 }];
    const services = [{ id: 2, service_name: "Wash", price: 60 }];
    const shop = { id: 3, name: "Branch 3", invoice_prefix: "B3-" };

    apiRequestMock
      .mockResolvedValueOnce(inventory)
      .mockResolvedValueOnce(services)
      .mockResolvedValueOnce(shop);

    const events = [];
    const listener = (e) => events.push(e.detail);
    window.addEventListener(OFFLINE_CATALOG_UPDATED_EVENT, listener);

    const ok = await refreshOfflineCatalog(3);
    window.removeEventListener(OFFLINE_CATALOG_UPDATED_EVENT, listener);

    expect(ok).toBe(true);
    const cached = readJSON(offlineCatalogKey(3));
    expect(cached.inventory).toEqual(inventory);
    expect(cached.services).toEqual(services);
    expect(cached.shop).toEqual(shop);
    expect(typeof cached.syncedAt).toBe("string");
    expect(events).toEqual([{ shopId: 3 }]);
  });

  it("skips when navigator.onLine is false", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const ok = await refreshOfflineCatalog(3);
    expect(ok).toBe(false);
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("never throws when apiRequest fails", async () => {
    apiRequestMock.mockRejectedValue(new Error("Network down"));
    await expect(refreshOfflineCatalog(3)).resolves.toBe(false);
  });
});
