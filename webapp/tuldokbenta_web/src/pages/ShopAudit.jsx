// pages/ShopAudit.jsx
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuditLog } from "../hooks/useAuditLog";
import { useActiveShop } from "../hooks/useActiveShop";
import AuditFilters from "../components/admin/AuditFilters";
import AuditList from "../components/admin/AuditList";
import { todayISODate } from "../utils/dateRange";
import { MAX_AUDIT_LIMIT } from "../utils/auditFilters";

/**
 * One page of the shop-scoped audit walk.
 *
 * Mirrors AdminAudit's `AuditPage` structure so loading, error, and empty states
 * are owned by each page rather than unmounting an in-flight fetch.
 */
const ShopAuditPage = ({ index, shopId, filters, shopsById, onLoaded }) => {
  const { events, nextCursor, actions, isLoading, error } = useAuditLog(
    filters,
    { shopScoped: true, shopId }
  );

  useEffect(() => {
    onLoaded(index, {
      actions,
      nextCursor,
      count: events.length,
      settled: !isLoading && !error,
    });
  }, [index, actions, nextCursor, events.length, isLoading, error, onLoaded]);

  if (isLoading) {
    return (
      <p className="py-6 text-center text-gray-500 dark:text-gray-400 animate-pulse">
        Loading events…
      </p>
    );
  }

  if (error) {
    return (
      <p role="alert" className="py-6 text-center text-red-700 dark:text-red-300">
        {error}
      </p>
    );
  }

  if (events.length === 0) {
    return index === 0 ? (
      <p className="text-gray-500 dark:text-gray-400 text-center italic py-8">
        No activity in this range.
      </p>
    ) : null;
  }

  return <AuditList events={events} shopsById={shopsById} />;
};

const initialFilters = () => {
  const today = todayISODate();
  return { from: today, to: today, actorId: "", action: "" };
};

/**
 * Shop-scoped audit log viewer for managers with `audit.view` (and super admins).
 *
 * Fetches `GET /api/audit` (which pins `shop_id` server-side from `X-Shop-Id`)
 * and deliberately avoids calling `/api/admin/shops` or `/api/admin/users`.
 */
const ShopAudit = () => {
  const { shopId, shop } = useActiveShop();
  const [filters, setFilters] = useState(initialFilters);
  const [cursors, setCursors] = useState([null]);
  const [pageInfo, setPageInfo] = useState({});

  const byId = useMemo(() => (shop ? { [shop.id]: shop } : {}), [shop]);

  // Reset keyset pagination if the active shop switches.
  useEffect(() => {
    setCursors([null]);
    setPageInfo({});
  }, [shopId]);

  const handleLoaded = useCallback((index, info) => {
    setPageInfo((prev) => {
      const existing = prev[index];
      if (
        existing &&
        existing.nextCursor === info.nextCursor &&
        existing.actions === info.actions &&
        existing.count === info.count &&
        existing.settled === info.settled
      ) {
        return prev;
      }
      return { ...prev, [index]: info };
    });
  }, []);

  const changeFilters = (next) => {
    setFilters(next);
    setCursors([null]);
    setPageInfo({});
  };

  const first = pageInfo[0];
  const last = pageInfo[cursors.length - 1];

  const loadMore = () => {
    if (last?.nextCursor) setCursors([...cursors, last.nextCursor]);
  };

  const loadedCount = Object.values(pageInfo).reduce(
    (sum, page) => sum + (page.settled ? page.count : 0),
    0
  );
  const isLoadingFirst = Boolean(first) && !first.settled;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="mb-5">
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100">
          Audit Log
        </h1>
        {shop?.name && (
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            Showing activity for <span className="font-semibold">{shop.name}</span>.
          </p>
        )}
      </div>

      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 mb-6 transition-colors space-y-4">
        <AuditFilters
          filters={filters}
          onChange={changeFilters}
          actions={first?.actions ?? []}
          hideShopFilter
          hideActorFilter
        />

        <div className="pt-1 border-t border-gray-200 dark:border-gray-700">
          <p className="text-sm text-gray-600 dark:text-gray-400 pt-3">
            <span className="font-semibold text-gray-800 dark:text-gray-100">
              {isLoadingFirst
                ? "Loading…"
                : `${loadedCount} ${loadedCount === 1 ? "event" : "events"} loaded`}
            </span>
            {" · "}
            {MAX_AUDIT_LIMIT} per page
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 transition-colors">
        <div className="space-y-3">
          {cursors.map((cursor, index) => (
            <ShopAuditPage
              key={`${shopId ?? "none"}-${cursor ?? "first"}`}
              index={index}
              shopId={shopId}
              filters={{ ...filters, cursor, limit: MAX_AUDIT_LIMIT }}
              shopsById={byId}
              onLoaded={handleLoaded}
            />
          ))}
        </div>

        {last?.nextCursor && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={loadMore}
              className="px-6 min-h-11 rounded-md border border-gray-300 dark:border-gray-600 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 font-medium transition"
            >
              Load more
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default ShopAudit;
