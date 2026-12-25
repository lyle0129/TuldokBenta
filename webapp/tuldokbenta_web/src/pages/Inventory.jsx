import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bell, Plus } from "lucide-react";
import { useInventory } from "../hooks/useInventory";
import { useShopProfile } from "../hooks/useShopProfile";
import { useFeedback } from "../context/FeedbackContext";
import SearchInput from "../components/shared/SearchInput";
import Pagination from "../components/shared/Pagination";
import ConfirmDialog from "../components/shared/ConfirmDialog";
import { pageSlice } from "../utils/sortRows";
import InventoryList from "../components/inventory/InventoryList";
import AddItemModal from "../components/inventory/AddItemModal";
import EditItemModal from "../components/inventory/EditItemModal";
import RestockModal from "../components/inventory/RestockModal";
import LowStockSettingsModal from "../components/inventory/LowStockSettingsModal";
import { PageHeader, SurfaceCard } from "../components/ui";
import { alertClass } from "../components/shared/fieldStyles";
import {
  getLowStockAlerts,
  normalizeLowStockConfig,
} from "../utils/lowStock";

const ALL = "__all__";
const ITEMS_PER_PAGE = 20;

/**
 * The item catalog. Toolbar panel over list panel, mirroring Closed Sales.
 *
 * Ordering is the admin's own, persisted as `sort_order` and moved with the ▲/▼
 * buttons on each card. The same order drives the catalog tiles on both Open
 * Sales pages, so the item sold most often can be put within thumb's reach.
 */
const Inventory = () => {
  const {
    inventory,
    isLoading,
    error,
    mutationError,
    isMutating,
    createInventoryItem,
    updateInventoryItem,
    deleteInventoryItem,
    restockInventoryItem,
    bulkUpdateLowStock,
    reorderInventory,
  } = useInventory();
  const {
    shopProfile,
    updateProfile,
    isMutating: isSavingProfile,
    mutationError: profileError,
  } = useShopProfile();

  const [searchParams, setSearchParams] = useSearchParams();
  const lowOnly = searchParams.get("filter") === "low";
  const setLowOnly = (next) => {
    const params = new URLSearchParams(searchParams);
    if (next) params.set("filter", "low");
    else params.delete("filter");
    setSearchParams(params, { replace: true });
    setPage(1);
  };

  const [query, setQuery] = useState("");
  const [classification, setClassification] = useState(ALL);
  const [page, setPage] = useState(1);

  const [isAdding, setIsAdding] = useState(false);
  const [isLowStockOpen, setIsLowStockOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [restockingItem, setRestockingItem] = useState(null);
  const [deletingItem, setDeletingItem] = useState(null);

  const lowStockConfig = useMemo(
    () => normalizeLowStockConfig(shopProfile?.low_stock_config),
    [shopProfile?.low_stock_config]
  );

  const lowStockAlerts = useMemo(
    () => getLowStockAlerts(inventory, lowStockConfig),
    [inventory, lowStockConfig]
  );

  const lowStockIdSet = useMemo(
    () => new Set(lowStockAlerts.all.map((i) => Number(i.id))),
    [lowStockAlerts.all]
  );

  const classifications = useMemo(
    () =>
      [...new Set(inventory.map((i) => i.item_classification).filter(Boolean))].sort(),
    [inventory]
  );

  const term = query.trim().toLowerCase();

  // Same predicate the sale catalog uses, so searching behaves identically here.
  const visibleItems = useMemo(
    () =>
      inventory.filter((item) => {
        if (lowOnly && !lowStockIdSet.has(Number(item.id))) {
          return false;
        }
        if (classification !== ALL && item.item_classification !== classification) {
          return false;
        }
        if (!term) return true;
        return (
          item.item_name?.toLowerCase().includes(term) ||
          item.item_classification?.toLowerCase().includes(term)
        );
      }),
    [inventory, lowOnly, lowStockIdSet, classification, term]
  );

  // ▲/▼ swap positions in the *full* catalog, so they can only be offered when
  // what is on screen is the full catalog.
  const isFiltered = term !== "" || classification !== ALL || lowOnly;
  const canReorder = !isFiltered;

  const {
    rows: pagedItems,
    totalPages,
    page: safePage,
  } = pageSlice(visibleItems, page, ITEMS_PER_PAGE);

  const lowCount = lowStockAlerts.all.length;
  const commCount = inventory.filter(
    (i) => i.commission_enabled && Number(i.commission_amount) > 0
  ).length;

  const { showSuccess, showError } = useFeedback();

  const moveItem = (id, direction) => {
    const index = inventory.findIndex((i) => i.id === id);
    const target = index + direction;
    if (index === -1 || target < 0 || target >= inventory.length) return;

    const orderedIds = inventory.map((i) => i.id);
    [orderedIds[index], orderedIds[target]] = [
      orderedIds[target],
      orderedIds[index],
    ];
    reorderInventory(orderedIds);
  };

  // Each handler closes its modal only on success, so a rejected write leaves
  // the form open with the error banner rather than silently discarding it.
  const handleCreate = async (item) => {
    if (await createInventoryItem(item)) {
      setIsAdding(false);
      showSuccess(`"${item.item_name}" added to inventory.`, "Item Added");
    }
  };

  const handleEditSave = async (id, updates) => {
    if (await updateInventoryItem(id, updates)) {
      setEditingItem(null);
      showSuccess("Inventory item updated.", "Item Updated");
    }
  };

  const handleRestock = async (id, amount) => {
    const targetName = restockingItem?.item_name || "item";
    if (await restockInventoryItem(id, amount)) {
      setRestockingItem(null);
      showSuccess(`Added +${amount} stock to "${targetName}".`, "Stock Updated");
    }
  };

  // Unlike the forms above, this one always closes: there is no typed input to
  // lose, and ConfirmDialog has nowhere to show an error — a failure surfaces
  // in the failure modal and page banner.
  const handleDeleteConfirm = async () => {
    if (!deletingItem) return;
    const targetName = deletingItem.item_name;
    const ok = await deleteInventoryItem(deletingItem.id);
    setDeletingItem(null);
    if (ok) {
      showSuccess(`"${targetName}" moved to Recently Deleted.`, "Item Deleted");
    } else {
      showError(`Could not delete "${targetName}".`, "Delete Failed");
    }
  };

  // The form modals render their own copy of the error, so the page
  // banner would otherwise be a duplicate sitting behind them.
  const isFormOpen =
    isAdding ||
    isLowStockOpen ||
    editingItem !== null ||
    restockingItem !== null;

  const handleSaveLowStockShopConfig = async (nextConfig) => {
    const updated = await updateProfile({ low_stock_config: nextConfig });
    if (updated) {
      showSuccess("Low-stock alert settings saved.", "Alerts Updated");
      return true;
    }
    showError("Could not save low-stock alert settings.", "Save Failed");
    return false;
  };

  const handleSaveLowStockItems = async (items) => {
    const ok = await bulkUpdateLowStock(items);
    if (ok) {
      showSuccess("Item low-stock settings updated.", "Items Updated");
      return true;
    }
    showError("Could not update item low-stock settings.", "Save Failed");
    return false;
  };

  const tabClass = (active) =>
    `px-4 min-h-11 rounded-md border text-sm font-medium whitespace-nowrap flex-shrink-0 transition-colors ${
      active
        ? "bg-blue-600 border-blue-600 text-white"
        : "bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
    }`;

  return (
    <div className="max-w-6xl mx-auto py-2 sm:py-4">
      <PageHeader
        title="Inventory"
        subtitle="Manage items, pricing, stock counts, and low-stock alerts."
      />

      {/* Toolbar */}
      <SurfaceCard padding="md" className="mb-4 sm:mb-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row gap-3">
          <SearchInput
            value={query}
            onChange={(val) => {
              setQuery(val);
              setPage(1);
            }}
            placeholder="Search items…"
            ariaLabel="Search inventory"
            className="flex-1"
          />
          <button
            type="button"
            onClick={() => setIsLowStockOpen(true)}
            className="flex items-center justify-center gap-2 px-4 min-h-11 rounded-lg border border-gray-300 dark:border-gray-700 bg-white hover:bg-gray-100 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 text-sm font-medium transition-colors flex-shrink-0"
          >
            <Bell size={16} className="text-amber-500" aria-hidden="true" />
            Low-Stock Alerts
          </button>
          <button
            type="button"
            onClick={() => setIsAdding(true)}
            className="flex items-center justify-center gap-2 px-5 min-h-11 rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 active:scale-[0.98] text-white text-sm font-semibold shadow-xs transition flex-shrink-0"
          >
            <Plus size={18} aria-hidden="true" />
            New Item
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={lowOnly}
            onClick={() => setLowOnly(!lowOnly)}
            className={`px-3.5 min-h-10 rounded-md border text-xs sm:text-sm font-semibold transition-colors ${
              lowOnly
                ? "bg-amber-500 border-amber-500 text-white"
                : "bg-white dark:bg-gray-800 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-900/40"
            }`}
          >
            Low Stock Only ({lowCount})
          </button>
          {lowOnly && (
            <button
              type="button"
              onClick={() => setLowOnly(false)}
              className="text-xs text-gray-600 dark:text-gray-300 hover:underline"
            >
              Show all items
            </button>
          )}
        </div>

        {classifications.length > 0 && (
          <div
            role="tablist"
            aria-label="Filter by classification"
            className="flex gap-2 overflow-x-auto scrollbar-hide -mx-1 px-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={classification === ALL}
              onClick={() => {
                setClassification(ALL);
                setPage(1);
              }}
              className={tabClass(classification === ALL)}
            >
              All
            </button>
            {classifications.map((cls) => (
              <button
                key={cls}
                type="button"
                role="tab"
                aria-selected={classification === cls}
                onClick={() => {
                  setClassification(cls);
                  setPage(1);
                }}
                className={tabClass(classification === cls)}
              >
                {cls}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1 border-t border-gray-200 dark:border-gray-700">
          <p className="text-sm text-gray-600 dark:text-gray-400 pt-3">
            <span className="font-semibold text-gray-800 dark:text-gray-100">
              {inventory.length} {inventory.length === 1 ? "item" : "items"}
            </span>
            {lowCount > 0 && (
              <>
                {" · "}
                <span className="font-semibold text-orange-600 dark:text-orange-400">
                  {lowCount} low on stock
                </span>
              </>
            )}
            {commCount > 0 && (
              <>
                {" · "}
                <span className="font-semibold text-indigo-700 dark:text-indigo-400">
                  {commCount} with commission
                </span>
              </>
            )}
          </p>
          {isFiltered && (
            <p className="text-xs italic text-gray-500 dark:text-gray-400 sm:ml-auto sm:pt-3">
              Clear the search and filter to reorder items
            </p>
          )}
        </div>
      </SurfaceCard>

      {/* List */}
      <SurfaceCard padding="md">
        {mutationError && !isFormOpen && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {mutationError}
          </div>
        )}

        {isLoading ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading inventory…
          </p>
        ) : error ? (
          <p
            role="alert"
            className="py-10 text-center text-red-700 dark:text-red-300"
          >
            {error}
          </p>
        ) : (
          <>
            <InventoryList
              items={pagedItems}
              startIndex={(safePage - 1) * ITEMS_PER_PAGE}
              totalCount={visibleItems.length}
              lowStockConfig={lowStockConfig}
              canReorder={canReorder}
              onMove={moveItem}
              onRestock={setRestockingItem}
              onEdit={setEditingItem}
              onDelete={setDeletingItem}
              emptyMessage={
                inventory.length === 0
                  ? "No items yet. Add your first one above."
                  : `No items match ${term ? `“${query}”` : "this filter"}.`
              }
            />
            <Pagination
              currentPage={safePage}
              totalPages={totalPages}
              onPageChange={setPage}
              totalItems={visibleItems.length}
              pageSize={ITEMS_PER_PAGE}
            />
          </>
        )}
      </SurfaceCard>

      <AddItemModal
        open={isAdding}
        onClose={() => setIsAdding(false)}
        onSubmit={handleCreate}
        classifications={classifications}
        existingNames={inventory.map((i) => i.item_name)}
        isSubmitting={isMutating}
        errorMessage={mutationError}
      />

      <EditItemModal
        item={editingItem}
        onClose={() => setEditingItem(null)}
        onSubmit={handleEditSave}
        classifications={classifications}
        isSubmitting={isMutating}
        errorMessage={mutationError}
      />

      <RestockModal
        item={restockingItem}
        onClose={() => setRestockingItem(null)}
        onConfirm={handleRestock}
        isSubmitting={isMutating}
        errorMessage={mutationError}
      />

      <LowStockSettingsModal
        open={isLowStockOpen}
        onClose={() => setIsLowStockOpen(false)}
        shopProfile={shopProfile}
        inventory={inventory}
        onSaveShopConfig={handleSaveLowStockShopConfig}
        onSaveItems={handleSaveLowStockItems}
        isSubmitting={isMutating || isSavingProfile}
        errorMessage={profileError || mutationError}
      />

      <ConfirmDialog
        open={deletingItem !== null}
        title="Delete Item"
        message={`Delete “${deletingItem?.item_name}”? This cannot be undone.`}
        confirmLabel="Delete"
        accent="red"
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeletingItem(null)}
      />
    </div>
  );
};

export default Inventory;
