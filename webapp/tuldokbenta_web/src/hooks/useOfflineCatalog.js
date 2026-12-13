// hooks/useOfflineCatalog.js
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "../api";
import { readJSON, writeJSON, offlineCatalogKey } from "../utils/storage";
import { ensureLegacyOfflineMigration } from "../utils/offlineMigration";
import {
  OFFLINE_CATALOG_UPDATED_EVENT,
  applyOfflineCatalogConfig,
  dispatchOfflineCatalogUpdated,
} from "../utils/offlineConfig";
import { useActiveShopId } from "./useActiveShop";

/**
 * The item and service catalog the offline sales page sells from.
 *
 * Reads the per-shop snapshot from `localStorage` and applies the shop's
 * `offline_config` (exclusions + pinned order) client-side. When no snapshot
 * has been synced for `shopId` yet, returns `isUncached: true` with empty
 * lists instead of hardcoded shop-specific defaults (ADR-006).
 */

const uncachedCatalog = () => ({
  inventory: [],
  services: [],
  shop: null,
  syncedAt: null,
  isUncached: true,
});

const loadCatalog = (shopId) => {
  if (!shopId) return uncachedCatalog();
  ensureLegacyOfflineMigration();

  const cached = readJSON(offlineCatalogKey(shopId));
  if (
    cached &&
    (cached.syncedAt || cached.inventory?.length || cached.services?.length)
  ) {
    return {
      inventory: cached.inventory || [],
      services: cached.services || [],
      shop: cached.shop || null,
      syncedAt: cached.syncedAt || null,
      isUncached: false,
    };
  }
  return uncachedCatalog();
};

export const useOfflineCatalog = () => {
  const shopId = useActiveShopId();

  const [catalog, setCatalog] = useState(() => loadCatalog(shopId));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const loadedFor = useRef(shopId);
  useEffect(() => {
    if (loadedFor.current === shopId) return;
    loadedFor.current = shopId;
    setCatalog(loadCatalog(shopId));
    setError(null);
  }, [shopId]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onUpdated = (event) => {
      const updatedShopId = event?.detail?.shopId;
      if (updatedShopId == null || updatedShopId === shopId) {
        setCatalog(loadCatalog(shopId));
      }
    };
    window.addEventListener(OFFLINE_CATALOG_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(OFFLINE_CATALOG_UPDATED_EVENT, onUpdated);
  }, [shopId]);

  const refresh = useCallback(async () => {
    if (!shopId) {
      setError("Choose a shop before refreshing the catalog.");
      return false;
    }

    setIsRefreshing(true);
    setError(null);
    try {
      const [inventory, services, shop] = await Promise.all([
        apiRequest("/inventory"),
        apiRequest("/services"),
        apiRequest("/shop-profile"),
      ]);

      if (!Array.isArray(inventory) || !Array.isArray(services)) {
        throw new Error("Unexpected response shape");
      }

      const next = {
        inventory,
        services,
        shop,
        syncedAt: new Date().toISOString(),
      };
      writeJSON(offlineCatalogKey(shopId), next);
      dispatchOfflineCatalogUpdated(shopId);
      setCatalog({ ...next, isUncached: false });
      return true;
    } catch (err) {
      console.error("Error refreshing offline catalog:", err);
      setError("Could not reach the server. Still using the last saved catalog.");
      return false;
    } finally {
      setIsRefreshing(false);
    }
  }, [shopId]);

  const applied = useMemo(
    () =>
      applyOfflineCatalogConfig(
        catalog.inventory,
        catalog.services,
        catalog.shop?.offline_config
      ),
    [catalog.inventory, catalog.services, catalog.shop]
  );

  return {
    inventory: applied.inventory,
    services: applied.services,
    shop: catalog.shop,
    offlineConfig: applied.offlineConfig,
    lastSyncedAt: catalog.syncedAt,
    isUncached: catalog.isUncached,
    refresh,
    isRefreshing,
    error,
  };
};
