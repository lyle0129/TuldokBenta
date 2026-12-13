// hooks/useOfflineCatalogSync.js
import { useEffect, useRef } from "react";
import { apiRequest } from "../api";
import { writeJSON, offlineCatalogKey } from "../utils/storage";
import { dispatchOfflineCatalogUpdated } from "../utils/offlineConfig";
import { useActiveShopId } from "./useActiveShop";

/**
 * Best-effort background refresh of `offline_catalog:{shopId}`.
 *
 * Skips when `shopId` is missing or the browser reports `navigator.onLine === false`,
 * and never throws so calling it from mutation `onSuccess` hooks never rejects
 * the underlying save.
 */
export const refreshOfflineCatalog = async (shopId) => {
  if (!shopId) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return false;
  }

  try {
    const [inventory, services, shop] = await Promise.all([
      apiRequest("/inventory"),
      apiRequest("/services"),
      apiRequest("/shop-profile"),
    ]);

    if (!Array.isArray(inventory) || !Array.isArray(services)) {
      return false;
    }

    const next = {
      inventory,
      services,
      shop,
      syncedAt: new Date().toISOString(),
    };
    writeJSON(offlineCatalogKey(shopId), next);
    dispatchOfflineCatalogUpdated(shopId);
    return true;
  } catch {
    return false;
  }
};

/**
 * Lightweight background sync hook mounted in `AppShell`.
 *
 * Keeps `offline_catalog:{shopId}` warm on sign-in, shop switch, and browser
 * reconnects without spamming requests when switching back and forth quickly.
 */
export const useOfflineCatalogSync = (throttleMs = 30_000) => {
  const shopId = useActiveShopId();
  const lastSyncRef = useRef({ shopId: null, at: 0 });
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (!shopId) return undefined;

    const trigger = (force = false) => {
      if (inFlightRef.current) return;
      const now = Date.now();
      if (
        !force &&
        lastSyncRef.current.shopId === shopId &&
        now - lastSyncRef.current.at < throttleMs
      ) {
        return;
      }

      inFlightRef.current = true;
      lastSyncRef.current = { shopId, at: now };
      void refreshOfflineCatalog(shopId).finally(() => {
        inFlightRef.current = false;
      });
    };

    trigger(false);

    if (typeof window === "undefined") return undefined;
    const onOnline = () => trigger(true);
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [shopId, throttleMs]);
};
