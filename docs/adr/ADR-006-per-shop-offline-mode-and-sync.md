# ADR-006: Per-Shop Offline Mode Configuration & Auto-Sync

- **Status:** Implemented
- **Date:** 2026-12-12
- **Chunks:** `09`
- **Depends on:** [ADR-001](ADR-001-database-branching-and-zero-data-loss-migrations.md)

---

## Context

Inspection of `webapp/tuldokbenta_web/src/hooks/useOfflineCatalog.js` and `src/pages/OpenSalesOffline.jsx` shows that MultiPOS Ticket 11 already introduced per-shop `localStorage` caching (`offline_catalog:{shopId}`, `offline_sales:{shopId}`, `offline_next_invoice:{shopId}`). However, **three shop-agnostic gaps remain**:

1. **Hardcoded Spincredible fallback (`src/data/offlineCatalogSeed.js`):** When a brand-new device or a newly created non-laundry shop opens `/open-sales-offline` before syncing once, `useOfflineCatalog` falls back to `SEED_INVENTORY` (Ariel/Tide/Downy/Bleach/Plastic) and `SEED_SERVICES` (Full Service/Wash/Dry/Fold).
2. **Manual/incidental refresh:** A shop's offline cache is only updated if the user visits `/open-sales` or manually clicks `"⟳ Refresh catalog"` on `/open-sales-offline`. If a manager edits prices on `/inventory` or `/services` and internet drops before anyone visits `/open-sales`, the offline catalog is stale.
3. **No per-shop offline customization:** Every shop gets the exact same offline behavior — shops cannot opt out of offline mode, set an offline-specific invoice prefix (e.g. `OFF-`), or pin/exclude specific items or services for a leaner offline till.

### Why NOT LocalStorage-Only Catalog Editing?
Making offline catalog items/prices independently editable inside `localStorage` is deliberately rejected because:
- `backend/controllers/openSalesController.js` deducts inventory by matching **`inventory.item_name` by exact string** (MultiPOS Risk R2). Any locally renamed or locally invented item in `localStorage` would fail to sync or silently corrupt stock when connectivity returns.
- Changes made in `localStorage` only affect one browser on one device, causing price/catalog drift between shifts and tablets at the same shop.

---

## Decision

### 1. Retire Hardcoded Spincredible Defaults
- Remove `SEED_INVENTORY` and `SEED_SERVICES` usage from `useOfflineCatalog.js` (delete `src/data/offlineCatalogSeed.js`).
- When a shop has no cached snapshot yet (`!cached`), `useOfflineCatalog` returns `{ inventory: [], services: [], shop: null, offlineConfig: DEFAULT_OFFLINE_CONFIG, isUncached: true }`.
- `OpenSalesOffline.jsx` renders a clear, shop-agnostic empty state:
  > *"Offline catalog has not been synced for this shop yet. Connect to the internet and press **Refresh catalog** once to save this shop's items and prices for offline use."*

### 2. DB-Backed Per-Shop `offline_config` (Synced to `localStorage`)
Add an additive JSONB column to `shops` in `backend/config/schema/v2OfflineConfig.js`:

```sql
ALTER TABLE shops
  ADD COLUMN IF NOT EXISTS offline_config JSONB NOT NULL DEFAULT '{
    "enabled": true,
    "invoice_prefix_override": null,
    "excluded_item_ids": [],
    "excluded_service_ids": [],
    "pinned_item_ids": [],
    "pinned_service_ids": []
  }'::jsonb;
```

**Behavior of each field:**
- `enabled` (`boolean`, default `true`): If `false`, Offline Sales is hidden from the shop's nav/page (showing a clear notice if navigated directly) for shops that don't allow offline queuing.
- `invoice_prefix_override` (`string | null`, max 10 chars): Optional prefix used only for offline receipts (e.g. `"OFF-"` instead of `"INV-"`), making offline receipts immediately identifiable before sync. Falls back to `shops.invoice_prefix` when `null`.
- `excluded_item_ids` / `excluded_service_ids` (`number[]`): Hides selected catalog rows from the offline grid without removing them from the online till (useful for shops with large catalogs).
- `pinned_item_ids` / `pinned_service_ids` (`number[]`): Floats high-frequency items/services to the top of the offline catalog grid.

### 3. API Contract (Extends Existing `/api/shop-profile` & `/api/admin/shops`)
- `GET /api/shop-profile` already serves the active shop's profile to all roles; include `offline_config` in its payload (so `useOfflineCatalog.refresh()` automatically caches it inside `localStorage["offline_catalog:{shopId}"]` under `cached.shop.offline_config` — zero new `localStorage` keys needed!).
- `PUT /api/shop-profile` (manager+) and `PUT /api/admin/shops/:id` (super_admin) accept and validate `offline_config` (sanitizing types, capping `invoice_prefix_override` length, ensuring ID arrays are integer arrays) and record it in the existing transactional `shop.update` audit log.

### 4. Automatic Background Sync into `localStorage`
Keep `localStorage["offline_catalog:{shopId}"]` warm automatically without user intervention:
1. **On login & shop switch:** Add a lightweight `useOfflineCatalogSync()` hook inside `AppShell` (`App.jsx`) that refreshes `offline_catalog:{shopId}` in the background whenever `shopId` changes and `navigator.onLine` is true (throttled/debounced so it doesn't spam requests, and silently ignored if offline).
2. **On catalog mutations:** Whenever a manager creates/edits/reorders/soft-deletes an item in `useInventory`, a service in `useServices`, or updates `useShopProfile`, update or refresh `offline_catalog:{shopId}` immediately upon mutation success.
3. **Offline filtering & ordering:** `useOfflineCatalog` applies `offline_config.excluded_*` and `offline_config.pinned_*` client-side from the cached snapshot, so the configured offline catalog works 100% identically offline and online.

### 5. Shop Settings UI
Add an **"Offline Mode"** section to `webapp/tuldokbenta_web/src/pages/ShopSettings.jsx` (manager+):
- Toggle: Enable/Disable Offline Sales for this shop.
- Input: Optional Offline Invoice Prefix override (shows preview e.g. `OFF-0001`).
- Pickers: Pin priority items/services to the top or exclude items/services from Offline Mode.
- Status readout: Last synced timestamp on this device + `"Sync Now"` button.

---

## Edge Cases & Guardrails
- **Existing cached snapshots:** Devices holding a pre-v2 `offline_catalog:{shopId}` snapshot without `shop.offline_config` fall back to `DEFAULT_OFFLINE_CONFIG` (`enabled: true`, empty arrays, no override) until next sync — zero breakage.
- **Deleted IDs in `pinned_*` / `excluded_*`:** Ignored harmlessly during client-side filtering if an item/service is later soft-deleted.
- **Offline invoice prefix & `invoice_seq`:** `OpenSalesOffline.jsx` already stamps numeric `invoice_seq` separately from the prefix string, and server-side `allocateInvoice` assigns the shop's canonical sequence on sync — if an offline sale used `OFF-0001`, syncing follows the existing `invoice_reassigned` receipt prompt cleanly (or preserves the prefix if unique).

---

## Chunk Breakdown

- **Chunk `09` — Per-Shop Offline Config & Auto-Sync:**
  - Add `backend/config/schema/v2OfflineConfig.js` (`shops.offline_config`), expose & validate in `shopProfileController.js` and `adminShopsController.js`.
  - Delete `offlineCatalogSeed.js`, update `useOfflineCatalog.js` to apply `offline_config` and return `isUncached`, add `useOfflineCatalogSync()` in `AppShell` + mutation sync hooks.
  - Update `OpenSalesOffline.jsx` empty/disabled states and add the Offline Mode settings panel in `ShopSettings.jsx`.
