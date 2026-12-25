import React, { useEffect, useState } from "react";
import { ChevronDown, RotateCcw, Trash2 } from "lucide-react";
import { useTrash } from "../hooks/useTrash";
import { useAuth } from "../hooks/useAuth";
import { PERMISSIONS, hasPermission } from "../utils/permissions";
import Modal from "../components/shared/Modal";
import TrashItemDetails from "../components/trash/TrashItemDetails";
import { formatDateTime } from "../utils/format";
import {
  alertClass,
  cancelButtonClass,
  noticeClass,
  rowActionAccents,
  rowActionClass,
  rowActionsClass,
  submitButtonClass,
} from "../components/shared/fieldStyles";

const PAGE_SIZE = 50;

const ENTITY_TABS = [
  { id: "all", label: "All" },
  { id: "open_sales", label: "Open Sales" },
  { id: "closed_sales", label: "Closed Sales" },
  { id: "inventory", label: "Inventory" },
  { id: "services", label: "Services" },
  { id: "payment_methods", label: "Payment Methods" },
  { id: "expenses", label: "Expenses" },
  { id: "expense_categories", label: "Expense Categories" },
];

const ENTITY_BADGES = {
  open_sales: {
    label: "Open Sale",
    cls: "bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200",
  },
  closed_sales: {
    label: "Closed Sale",
    cls: "bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200",
  },
  inventory: {
    label: "Inventory",
    cls: "bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200",
  },
  services: {
    label: "Service",
    cls: "bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200",
  },
  payment_methods: {
    label: "Payment Method",
    cls: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
  },
  expenses: {
    label: "Expense",
    cls: "bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200",
  },
  expense_categories: {
    label: "Expense Category",
    cls: "bg-teal-100 text-teal-800 dark:bg-teal-900/60 dark:text-teal-200",
  },
};

const restoreExplanation = (item) => {
  if (!item) return "";
  if (item.entity_type === "open_sales") {
    return "Restoring this open sale will return it to Open Sales under this shop's next free invoice number and re-deduct its item quantities from inventory stock. Restore will fail if current stock is insufficient.";
  }
  if (item.entity_type === "closed_sales") {
    if (item.metadata?.restocked_on_delete) {
      return "Inventory was restocked when this closed sale was deleted. Restoring it will return it to Closed Sales under this shop's next free invoice number and re-deduct those item quantities from inventory stock.";
    }
    return "Restoring this closed sale will return it to Closed Sales under this shop's next free invoice number and include it in sales reports again. Inventory stock will not be changed.";
  }
  if (item.entity_type === "expenses") {
    return "Restoring this expense will return it to the Expenses ledger and include it in reports again. Restore will fail if an active imported expense already carries the same import hash.";
  }
  if (item.entity_type === "expense_categories") {
    return "Restoring this expense category will make it active again. Restore will fail if an active category already uses the same code.";
  }
  return "Restoring this record will make it active again. Restore will fail if an active record already uses the same name or code.";
};

const formatShortage = (entry) => {
  if (typeof entry === "string") return entry;
  if (!entry || typeof entry !== "object") return String(entry);
  const name = entry.item_name || entry.item || "Item";
  if (entry.needed !== undefined && entry.available !== undefined) {
    return `${name}: needs ${entry.needed}, available ${entry.available}`;
  }
  if (entry.shortfall !== undefined) {
    return `${name}: short by ${entry.shortfall}`;
  }
  return entry.message || name;
};

const Trash = () => {
  const [type, setType] = useState("all");
  const [offset, setOffset] = useState(0);
  const [expandedKeys, setExpandedKeys] = useState(() => new Set());
  const [confirmingItem, setConfirmingItem] = useState(null);
  const [restoreError, setRestoreError] = useState(null);
  const [restoreShortages, setRestoreShortages] = useState([]);
  const [feedback, setFeedback] = useState(null);

  const session = useAuth();
  const canRestore = hasPermission(session?.user, PERMISSIONS.TRASH_RESTORE);

  const { items, total, hasMore, isLoading, isFetching, error, restoreItem, isRestoring } =
    useTrash({ type, limit: PAGE_SIZE, offset });

  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(timer);
  }, [feedback]);

  const handleSelectType = (nextType) => {
    setType(nextType);
    setOffset(0);
    setExpandedKeys(new Set());
  };

  const toggleExpanded = (key) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const openRestoreDialog = (item) => {
    setConfirmingItem(item);
    setRestoreError(null);
    setRestoreShortages([]);
  };

  const closeRestoreDialog = () => {
    if (isRestoring) return;
    setConfirmingItem(null);
    setRestoreError(null);
    setRestoreShortages([]);
  };

  const handleConfirmRestore = async () => {
    if (!confirmingItem) return;
    setRestoreError(null);
    setRestoreShortages([]);

    const res = await restoreItem(
      confirmingItem.entity_type,
      confirmingItem.id,
      confirmingItem
    );

    if (!res.ok) {
      setRestoreError(res.message || "Could not restore this item.");
      const shortages = res.data?.shortages || res.data?.details;
      if (Array.isArray(shortages)) {
        setRestoreShortages(shortages);
      }
      return;
    }

    const restoredLabel = confirmingItem.label || `#${confirmingItem.id}`;
    const newInvoice = res.data?.invoice_number;
    setConfirmingItem(null);
    setFeedback(
      newInvoice
        ? `Restored "${restoredLabel}" as ${newInvoice}.`
        : `Restored "${restoredLabel}".`
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2.5">
            <Trash2 className="w-7 h-7 text-gray-500 dark:text-gray-400" />
            Recently Deleted
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            Review soft-deleted sales, inventory, services, payment methods, and expenses for this shop and restore mistakes safely.
          </p>
          {!canRestore && (
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              Read-only view — restore permission is required to recover deleted items.
            </p>
          )}
        </div>
        {isFetching && !isLoading && (
          <span className="text-xs text-gray-500 dark:text-gray-400">
            Refreshing…
          </span>
        )}
      </div>

      {feedback && (
        <div
          role="status"
          className="mb-4 rounded-lg border border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950 px-4 py-3 text-sm text-green-800 dark:text-green-200 flex items-center justify-between gap-3"
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-medium underline hover:no-underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Entity Type Filter Tabs */}
      <div
        role="tablist"
        aria-label="Filter deleted items by type"
        className="flex flex-wrap gap-2 mb-6"
      >
        {ENTITY_TABS.map((tab) => {
          const active = type === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSelectType(tab.id)}
              className={`px-3.5 py-2 min-h-10 rounded-full text-sm font-medium border transition-colors ${
                active
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 transition-colors">
        {isLoading ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading recently deleted items…
          </p>
        ) : error ? (
          <p role="alert" className="py-10 text-center text-red-700 dark:text-red-300">
            {error}
          </p>
        ) : items.length === 0 ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 italic">
            No deleted items found.
          </p>
        ) : (
          <>
            <div className="space-y-4">
              {items.map((item) => {
                const badge = ENTITY_BADGES[item.entity_type] ?? {
                  label: item.entity_type,
                  cls: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
                };
                const restockedOnDelete =
                  item.entity_type === "closed_sales" &&
                  Boolean(item.metadata?.restocked_on_delete);

                const itemKey = `${item.entity_type}-${item.id}`;
                const isExpanded = expandedKeys.has(itemKey);
                const detailsId = `trash-details-${itemKey}`;

                return (
                  <div
                    key={itemKey}
                    className="border border-gray-200 dark:border-gray-700 rounded-lg shadow-sm bg-white dark:bg-gray-800 hover:shadow-md transition overflow-hidden"
                  >
                    <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:justify-between sm:items-start gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          {restockedOnDelete && (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                              Restocked
                            </span>
                          )}
                          {item.delete_reason && (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200">
                              Reason: {item.delete_reason}
                            </span>
                          )}
                        </div>

                        <h3 className="font-semibold text-lg text-gray-900 dark:text-gray-100 truncate">
                          {item.label}
                        </h3>

                        {item.summary && (
                          <p className="text-sm text-gray-700 dark:text-gray-300 mt-0.5">
                            {item.summary}
                          </p>
                        )}

                        <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-1.5">
                          Deleted by{" "}
                          <span className="font-medium text-gray-700 dark:text-gray-300">
                            {item.deleted_by_username || "Unknown"}
                          </span>{" "}
                          · {formatDateTime(item.deleted_at)}
                        </p>

                        <button
                          type="button"
                          onClick={() => toggleExpanded(itemKey)}
                          aria-expanded={isExpanded}
                          aria-controls={detailsId}
                          className="mt-2.5 inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors"
                        >
                          <ChevronDown
                            className={`w-4 h-4 transition-transform ${
                              isExpanded ? "rotate-180" : ""
                            }`}
                            aria-hidden="true"
                          />
                          {isExpanded ? "Hide contents" : "Show contents"}
                        </button>
                      </div>

                      {canRestore && (
                        <div className={rowActionsClass}>
                          <button
                            type="button"
                            onClick={() => openRestoreDialog(item)}
                            className={rowActionClass(rowActionAccents.green)}
                          >
                            <RotateCcw className="w-4 h-4" />
                            Restore
                          </button>
                        </div>
                      )}
                    </div>

                    {isExpanded && (
                      <div
                        id={detailsId}
                        className="px-4 sm:px-5 py-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-900/50 text-sm text-gray-800 dark:text-gray-100"
                      >
                        <TrashItemDetails item={item} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {(offset > 0 || hasMore) && (
              <div className="mt-6 pt-4 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3">
                <span className="text-sm text-gray-500 dark:text-gray-400">
                  Showing {offset + 1}–{offset + items.length}
                  {total !== null ? ` of ${total}` : ""}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={offset === 0}
                    onClick={() => {
                      setExpandedKeys(new Set());
                      setOffset((prev) => Math.max(0, prev - PAGE_SIZE));
                    }}
                    className="px-3.5 py-2 min-h-10 rounded-md border border-gray-300 dark:border-gray-600 text-sm font-medium text-gray-700 dark:text-gray-200 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-100 dark:hover:bg-gray-700"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={!hasMore}
                    onClick={() => {
                      setExpandedKeys(new Set());
                      setOffset((prev) => prev + PAGE_SIZE);
                    }}
                    className="px-3.5 py-2 min-h-10 rounded-md border border-gray-300 dark:border-gray-600 text-sm font-medium text-gray-700 dark:text-gray-200 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-100 dark:hover:bg-gray-700"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Restore Confirmation Dialog */}
      <Modal
        open={Boolean(confirmingItem)}
        onClose={closeRestoreDialog}
        title={
          confirmingItem
            ? `Restore ${confirmingItem.label}?`
            : "Restore Item"
        }
        accent="green"
        size="md"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
            <button
              type="button"
              onClick={closeRestoreDialog}
              disabled={isRestoring}
              className={cancelButtonClass}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmRestore}
              disabled={isRestoring}
              className={submitButtonClass("bg-green-600 hover:bg-green-700")}
            >
              {isRestoring ? "Restoring…" : "Confirm Restore"}
            </button>
          </div>
        }
      >
        {restoreError && (
          <div role="alert" className={`mb-4 ${alertClass}`}>
            <p className="font-medium">{restoreError}</p>
            {restoreShortages.length > 0 && (
              <ul className="mt-2 list-disc pl-5 space-y-0.5 text-xs">
                {restoreShortages.map((s, idx) => (
                  <li key={idx}>{formatShortage(s)}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {confirmingItem && (
          <div className="space-y-3 text-sm text-gray-700 dark:text-gray-300">
            <p className="font-medium text-gray-900 dark:text-gray-100">
              {confirmingItem.label}
              {confirmingItem.summary ? ` — ${confirmingItem.summary}` : ""}
            </p>
            <div className={noticeClass}>
              {restoreExplanation(confirmingItem)}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default Trash;
