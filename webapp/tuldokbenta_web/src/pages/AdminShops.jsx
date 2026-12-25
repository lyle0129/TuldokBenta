// pages/AdminShops.jsx
import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useAdminShops } from "../hooks/useAdminShops";
import { useFeedback } from "../context/FeedbackContext";
import SearchInput from "../components/shared/SearchInput";
import ConfirmDialog from "../components/shared/ConfirmDialog";
import FilterTabs from "../components/shared/FilterTabs";
import SortControl from "../components/shared/SortControl";
import Pagination from "../components/shared/Pagination";
import ShopsList from "../components/admin/ShopsList";
import AddShopModal from "../components/admin/AddShopModal";
import EditShopModal from "../components/admin/EditShopModal";
import ReceiptPreviewModal from "../components/admin/ReceiptPreviewModal";
import { alertClass } from "../components/shared/fieldStyles";
import { sortRows, pageSlice } from "../utils/sortRows";

/** Matches SALES_PER_PAGE on the closed-sales list. */
const SHOPS_PER_PAGE = 10;

const STATUS_OPTIONS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

/**
 * How each sort field is read off a shop. Accessors rather than column names —
 * nothing here is ever handed to the server, and sorting stays a pure function
 * of the array already in the cache.
 */
const SORT_FIELDS = [
  { value: "name", label: "Name", get: (s) => s.name },
  { value: "slug", label: "Slug", get: (s) => s.slug },
  { value: "status", label: "Status", get: (s) => Boolean(s.is_active) },
  { value: "created", label: "Date created", get: (s) => s.created_at },
];

/**
 * Opening and closing branches.
 *
 * Same toolbar-over-list layout as PaymentMethods, Services and Inventory. The
 * one structural difference is that there is no delete: five tables reference
 * shops(id), the backend exposes no DELETE route, and deactivation is the
 * removal path.
 */
const AdminShops = () => {
  const {
    shops,
    isLoading,
    error,
    mutationError,
    isMutating,
    createShop,
    updateShop,
    setShopActive,
    saveShopLogo,
  } = useAdminShops();

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [sortBy, setSortBy] = useState("name");
  const [sortOrder, setSortOrder] = useState("asc");
  const [page, setPage] = useState(1);
  const [isAdding, setIsAdding] = useState(false);
  const [editingShop, setEditingShop] = useState(null);
  const [editWarning, setEditWarning] = useState(null);
  const [previewShop, setPreviewShop] = useState(null);
  const [togglingShop, setTogglingShop] = useState(null);

  const term = query.trim().toLowerCase();

  const matchingShops = useMemo(() => {
    const filtered = shops.filter((shop) => {
      if (status === "active" && !shop.is_active) return false;
      if (status === "inactive" && shop.is_active) return false;
      if (!term) return true;
      return (
        shop.name?.toLowerCase().includes(term) ||
        shop.slug?.toLowerCase().includes(term)
      );
    });

    const field = SORT_FIELDS.find((f) => f.value === sortBy) ?? SORT_FIELDS[0];
    return sortRows(filtered, field.get, sortOrder);
  }, [shops, term, status, sortBy, sortOrder]);

  // Narrowing the list under someone standing on page 3 would otherwise leave
  // them on a blank page with no way back.
  useEffect(() => {
    setPage(1);
  }, [term, status, sortBy, sortOrder]);

  const {
    rows: visibleShops,
    totalPages,
    page: safePage,
  } = pageSlice(matchingShops, page, SHOPS_PER_PAGE);

  const activeCount = shops.filter((s) => s.is_active).length;

  /**
   * The logo is a second request, made after the shop exists.
   *
   * A new shop has no id to upload against until it is created, so the modal
   * holds the picked file and it is sent here. A failed upload does not undo the
   * shop — the admin has a shop with no logo, which they can fix by editing it,
   * and that is a better outcome than losing the shop.
   */
  const { showSuccess, showError } = useFeedback();

  const handleCreate = async (shop, pendingLogo) => {
    const created = await createShop(shop);
    if (!created) return;

    if (pendingLogo) await saveShopLogo(created.id, pendingLogo);
    setIsAdding(false);
    const cloned = created.cloned_from;
    const message = cloned
      ? `Shop "${created.name || shop.name}" created (copied ${cloned.inventory_count} items, ${cloned.services_count} services from ${cloned.name}).`
      : `Shop "${created.name || shop.name}" created.`;
    showSuccess(message, "Shop Created");
  };

  /**
   * Closes on a clean save, and stays open holding the warning otherwise.
   *
   * The write has already succeeded either way — the warning is information
   * about a consequence, not a refusal. Closing the modal and dropping it on
   * the floor is what Requirement 2.7 exists to prevent.
   *
   * `pendingLogo` is undefined when the logo was not touched, null when it was
   * cleared, and a File when a new one was picked — so an edit to the address
   * alone sends no logo request at all.
   */
  const handleEditSave = async (id, updates, pendingLogo) => {
    const updated = await updateShop(id, updates);
    if (!updated) return;

    if (pendingLogo !== undefined) {
      if (!(await saveShopLogo(id, pendingLogo))) return;
    }

    if (updated.warning) {
      setEditingShop(updated);
      setEditWarning(updated.warning);
      return;
    }

    closeEdit();
    showSuccess(`Shop "${updated.name || "settings"}" updated.`, "Shop Updated");
  };

  const closeEdit = () => {
    setEditingShop(null);
    setEditWarning(null);
  };

  const openEdit = (shop) => {
    setEditWarning(null);
    setEditingShop(shop);
  };

  const handleToggleConfirm = async () => {
    if (!togglingShop) return;
    const name = togglingShop.name;
    const nextActive = !togglingShop.is_active;
    const ok = await setShopActive(togglingShop.id, nextActive);
    setTogglingShop(null);
    if (ok) {
      showSuccess(
        `Shop "${name}" ${nextActive ? "reactivated" : "deactivated"}.`,
        "Shop Updated"
      );
    } else {
      showError(`Could not update shop "${name}".`, "Update Failed");
    }
  };

  const isFormOpen = isAdding || editingShop !== null;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <h1 className="text-2xl sm:text-3xl font-bold mb-5 text-gray-800 dark:text-gray-100">
        Shops
      </h1>

      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 mb-6 transition-colors space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Search shops…"
            ariaLabel="Search shops"
            className="flex-1"
          />
          <button
            type="button"
            onClick={() => setIsAdding(true)}
            className="flex items-center justify-center gap-2 px-6 min-h-11 rounded-md bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-semibold transition flex-shrink-0"
          >
            <Plus size={18} aria-hidden="true" />
            New Shop
          </button>
        </div>

        <FilterTabs
          options={STATUS_OPTIONS}
          value={status}
          onChange={setStatus}
          ariaLabel="Filter shops by status"
        />

        <SortControl
          idPrefix="shops"
          fields={SORT_FIELDS}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onChange={(field, order) => {
            setSortBy(field);
            setSortOrder(order);
          }}
        />

        {/* The unfiltered totals — the figure worth knowing at a glance. The
            filtered range is Pagination's "Showing X–Y of N". */}
        <div className="pt-1 border-t border-gray-200 dark:border-gray-700">
          <p className="text-sm text-gray-600 dark:text-gray-400 pt-3">
            <span className="font-semibold text-gray-800 dark:text-gray-100">
              {shops.length} {shops.length === 1 ? "shop" : "shops"}
            </span>
            {" · "}
            <span className="font-semibold text-green-700 dark:text-green-400">
              {activeCount} active
            </span>
          </p>
        </div>
      </div>

      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 transition-colors">
        {mutationError && !isFormOpen && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {mutationError}
          </div>
        )}

        {isLoading ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading shops…
          </p>
        ) : error ? (
          <p role="alert" className="py-10 text-center text-red-700 dark:text-red-300">
            {error}
          </p>
        ) : (
          <>
            <ShopsList
              shops={visibleShops}
              onEdit={openEdit}
              onPreview={setPreviewShop}
              onToggleActive={setTogglingShop}
              emptyMessage={
                shops.length === 0
                  ? "No shops yet. Create your first one above."
                  : term
                    ? `No shops match “${query}”.`
                    : "No shops match this filter."
              }
            />

            <Pagination
              currentPage={safePage}
              totalPages={totalPages}
              onPageChange={setPage}
              totalItems={matchingShops.length}
              pageSize={SHOPS_PER_PAGE}
            />
          </>
        )}
      </div>

      <AddShopModal
        open={isAdding}
        onClose={() => setIsAdding(false)}
        onSubmit={handleCreate}
        shops={shops}
        existingSlugs={shops.map((s) => s.slug)}
        isSubmitting={isMutating}
        errorMessage={mutationError}
      />

      <EditShopModal
        shop={editingShop}
        onClose={closeEdit}
        onSubmit={handleEditSave}
        warning={editWarning}
        isSubmitting={isMutating}
        errorMessage={mutationError}
      />

      <ReceiptPreviewModal
        shop={previewShop}
        onClose={() => setPreviewShop(null)}
      />

      <ConfirmDialog
        open={togglingShop !== null}
        title={togglingShop?.is_active ? "Deactivate Shop" : "Reactivate Shop"}
        message={
          togglingShop?.is_active
            ? `Deactivate “${togglingShop?.name}”? It disappears from every shop picker and nobody can take a sale there. Its sales, stock and history are untouched and come back if you reactivate it.`
            : `Reactivate “${togglingShop?.name}”? It reappears in the shop picker for everyone assigned to it.`
        }
        confirmLabel={togglingShop?.is_active ? "Deactivate" : "Reactivate"}
        accent={togglingShop?.is_active ? "red" : "green"}
        onConfirm={handleToggleConfirm}
        onCancel={() => setTogglingShop(null)}
      />
    </div>
  );
};

export default AdminShops;
