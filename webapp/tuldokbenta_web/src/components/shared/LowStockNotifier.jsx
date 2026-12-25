// components/shared/LowStockNotifier.jsx
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, X } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useActiveShopId } from "../../hooks/useActiveShop";
import { useShopProfile } from "../../hooks/useShopProfile";
import { useInventory } from "../../hooks/useInventory";
import {
  getLowStockAlerts,
  readLowStockPopupState,
  shouldShowLowStockPopup,
  writeLowStockPopupState,
} from "../../utils/lowStock";

const CHECK_INTERVAL_MS = 60 * 1000;
const SNOOZE_ONE_HOUR_MS = 60 * 60 * 1000;

/**
 * Non-blocking periodic popup mounted inside AppShell.
 * Top-right on mobile so it never overlaps the Open Sales bottom CartBar;
 * bottom-right on desktop.
 */
const LowStockNotifier = () => {
  const session = useAuth();
  const shopId = useActiveShopId();
  const navigate = useNavigate();
  const { shopProfile } = useShopProfile();
  const { inventory } = useInventory();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [stateVersion, setStateVersion] = useState(0);

  const userRole = session?.user?.role ?? null;
  const canManageInventory =
    userRole === "manager" || userRole === "super_admin";

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), CHECK_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, []);

  const alerts = useMemo(
    () => getLowStockAlerts(inventory, shopProfile?.low_stock_config),
    [inventory, shopProfile?.low_stock_config]
  );

  const visible = useMemo(() => {
    if (!session?.user || !shopId) return false;
    const state = readLowStockPopupState(shopId);
    return shouldShowLowStockPopup({
      alerts,
      config: alerts.config,
      userRole,
      state,
      nowMs,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user, shopId, alerts, userRole, nowMs, stateVersion]);

  if (!visible) return null;

  const dismiss = () => {
    const now = Date.now();
    writeLowStockPopupState(shopId, {
      dismissedAt: now,
      snoozeUntil: null,
      dismissedIds: alerts.all.map((item) => Number(item.id)),
    });
    setNowMs(now);
    setStateVersion((v) => v + 1);
  };

  const snoozeOneHour = () => {
    const now = Date.now();
    const existing = readLowStockPopupState(shopId);
    writeLowStockPopupState(shopId, {
      dismissedAt: existing?.dismissedAt ?? now,
      snoozeUntil: now + SNOOZE_ONE_HOUR_MS,
      dismissedIds: existing?.dismissedIds ?? alerts.all.map((item) => Number(item.id)),
    });
    setNowMs(now);
    setStateVersion((v) => v + 1);
  };

  const viewInventory = () => {
    dismiss();
    navigate("/inventory?filter=low");
  };

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label="Low stock alert"
      className="fixed top-20 right-4 md:top-auto md:bottom-5 md:right-5 z-40 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-gray-800 shadow-xl overflow-hidden"
    >
      <div className="px-3.5 py-2.5 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle
            size={16}
            className="text-amber-600 dark:text-amber-400 shrink-0"
            aria-hidden="true"
          />
          <span className="font-semibold text-sm text-amber-900 dark:text-amber-100 truncate">
            Low Stock Alert
          </span>
          <span className="px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-200 text-amber-900 dark:bg-amber-800 dark:text-amber-100">
            {alerts.all.length}
          </span>
        </div>

        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss low stock alert"
          className="p-1 rounded text-amber-700 dark:text-amber-300 hover:bg-amber-200/60 dark:hover:bg-amber-800/60"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <ul className="max-h-52 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-700">
        {alerts.all.map((item) => {
          const isOut = item._stockStatus === "out_of_stock";
          return (
            <li
              key={item.id}
              className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
            >
              <span className="font-medium text-gray-800 dark:text-gray-100 truncate">
                {item.item_name}
              </span>
              <span
                className={`shrink-0 px-2 py-0.5 rounded-full font-semibold ${
                  isOut
                    ? "bg-red-100 text-red-700 dark:bg-red-900/60 dark:text-red-200"
                    : "bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200"
                }`}
              >
                {isOut
                  ? "Out of stock"
                  : `${item.stock} / ${item._threshold}`}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="px-3 py-2.5 bg-gray-50 dark:bg-gray-900/50 border-t border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={snoozeOneHour}
          className="px-2.5 py-1.5 rounded-md border border-gray-300 dark:border-gray-600 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
        >
          Snooze 1h
        </button>
        <button
          type="button"
          onClick={dismiss}
          className="px-2.5 py-1.5 rounded-md border border-amber-300 dark:border-amber-700 bg-amber-100 dark:bg-amber-900/50 text-xs font-medium text-amber-900 dark:text-amber-100 hover:bg-amber-200 dark:hover:bg-amber-900/80"
        >
          Dismiss
        </button>
        {canManageInventory && (
          <button
            type="button"
            onClick={viewInventory}
            className="px-2.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white"
          >
            View Inventory
          </button>
        )}
      </div>
    </aside>
  );
};

export default LowStockNotifier;
