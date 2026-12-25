// components/expenses/ExpenseCategoriesPanel.jsx
import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import SearchInput from "../shared/SearchInput";
import DeleteExpenseModal from "./DeleteExpenseModal";
import { useFeedback } from "../../context/FeedbackContext";
import {
  alertClass,
  inputClass,
  rowActionAccents,
  rowActionClass,
  rowActionsClass,
  rowCardClass,
} from "../shared/fieldStyles";

const arrowClass =
  "w-11 h-11 flex-shrink-0 flex items-center justify-center rounded-md bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-300 dark:hover:bg-gray-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors";

/**
 * Starter template banner shown whenever a shop has 0 active expense categories.
 */
export const StarterTemplateBanner = ({
  onSeed,
  onStartCustom,
  isMutating = false,
}) => (
  <div
    role="region"
    aria-label="Expense category starter templates"
    className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 p-4 sm:p-5 mb-6"
  >
    <div className="flex items-start gap-3">
      <Sparkles
        className="w-5 h-5 text-blue-600 dark:text-blue-400 mt-0.5 flex-shrink-0"
        aria-hidden="true"
      />
      <div className="flex-1 min-w-0">
        <h2 className="text-base font-semibold text-blue-950 dark:text-blue-100">
          Set up your expense categories
        </h2>
        <p className="text-sm text-blue-900/80 dark:text-blue-200/80 mt-1">
          This shop has no active expense categories yet. Pick an optional
          starter template or start with a custom category.
        </p>
        <div className="flex flex-wrap gap-2.5 mt-4">
          <button
            type="button"
            disabled={isMutating}
            onClick={() => onSeed("laundry")}
            className="px-4 py-2 min-h-11 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition disabled:opacity-60"
          >
            Laundry Shop
          </button>
          <button
            type="button"
            disabled={isMutating}
            onClick={() => onSeed("general")}
            className="px-4 py-2 min-h-11 rounded-md bg-white dark:bg-gray-800 border border-blue-300 dark:border-blue-700 text-blue-800 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-gray-700 text-sm font-semibold transition disabled:opacity-60"
          >
            General Business
          </button>
          <button
            type="button"
            disabled={isMutating}
            onClick={onStartCustom}
            className="px-4 py-2 min-h-11 rounded-md bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 text-sm font-medium transition disabled:opacity-60"
          >
            Add Custom Category
          </button>
        </div>
      </div>
    </div>
  </div>
);

/**
 * Expense categories management panel: create, rename, toggle active,
 * reorder, and soft-delete (with optional reason).
 */
const ExpenseCategoriesPanel = ({
  categories = [],
  activeCategoriesCount = 0,
  isLoading = false,
  error = null,
  mutationError = null,
  isMutating = false,
  focusAddSignal = 0,
  onCreateCategory,
  onSeedCategories,
  onUpdateCategory,
  onReorderCategories,
  onDeleteCategory,
}) => {
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState("");
  const [deletingCategory, setDeletingCategory] = useState(null);
  const addInputRef = useRef(null);
  const { showSuccess, showError } = useFeedback();

  useEffect(() => {
    if (focusAddSignal > 0) {
      addInputRef.current?.focus();
    }
  }, [focusAddSignal]);

  const term = query.trim().toLowerCase();
  const visibleCategories = categories.filter((cat) => {
    if (!term) return true;
    return (
      cat.name?.toLowerCase().includes(term) ||
      cat.code?.toLowerCase().includes(term)
    );
  });

  const canReorder = term === "";

  const moveCategory = (id, direction) => {
    const index = categories.findIndex((c) => c.id === id);
    const target = index + direction;
    if (index === -1 || target < 0 || target >= categories.length) return;
    const orderedIds = categories.map((c) => c.id);
    [orderedIds[index], orderedIds[target]] = [
      orderedIds[target],
      orderedIds[index],
    ];
    onReorderCategories(orderedIds);
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || isMutating) return;
    if (await onCreateCategory({ name: trimmed })) {
      setNewName("");
      showSuccess(`Category "${trimmed}" added.`, "Category Added");
    }
  };

  const startRename = (cat) => {
    setEditingId(cat.id);
    setEditingName(cat.name ?? "");
  };

  const saveRename = async (id) => {
    const trimmed = editingName.trim();
    if (!trimmed || isMutating) return;
    if (await onUpdateCategory(id, { name: trimmed })) {
      setEditingId(null);
      setEditingName("");
      showSuccess(`Category renamed to "${trimmed}".`, "Category Updated");
    }
  };

  const handleDeleteConfirm = async (reason) => {
    if (!deletingCategory) return;
    const name = deletingCategory.name;
    const ok = await onDeleteCategory(deletingCategory.id, reason);
    if (ok) {
      setDeletingCategory(null);
      showSuccess(`Category "${name}" moved to Recently Deleted.`, "Category Deleted");
    }
  };

  const deletingUsage = Number(deletingCategory?.usage_count ?? 0);

  return (
    <div className="space-y-6">
      {!isLoading && activeCategoriesCount === 0 && (
        <StarterTemplateBanner
          onSeed={onSeedCategories}
          onStartCustom={() => addInputRef.current?.focus()}
          isMutating={isMutating}
        />
      )}

      {/* Add & Search Toolbar */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 space-y-4">
        <form
          onSubmit={handleCreateSubmit}
          className="flex flex-col sm:flex-row gap-3"
        >
          <input
            ref={addInputRef}
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New category name (e.g. Electricity, Detergent)…"
            aria-label="New category name"
            className={`${inputClass} flex-1`}
          />
          <button
            type="submit"
            disabled={!newName.trim() || isMutating}
            className="flex items-center justify-center gap-2 px-5 min-h-11 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0"
          >
            <Plus size={18} aria-hidden="true" />
            Add Category
          </button>
        </form>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-3 border-t border-gray-200 dark:border-gray-700">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Filter categories…"
            ariaLabel="Filter categories"
            className="flex-1"
          />
          <p className="text-sm text-gray-600 dark:text-gray-400">
            <span className="font-semibold text-gray-800 dark:text-gray-100">
              {categories.length}{" "}
              {categories.length === 1 ? "category" : "categories"}
            </span>
            {" · "}
            <span className="font-semibold text-green-700 dark:text-green-400">
              {activeCategoriesCount} active
            </span>
          </p>
        </div>
        {!canReorder && (
          <p className="text-xs italic text-gray-500 dark:text-gray-400">
            Clear the filter to reorder categories
          </p>
        )}
      </div>

      {/* Category List */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6">
        {mutationError && !deletingCategory && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {mutationError}
          </div>
        )}

        {isLoading ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading categories…
          </p>
        ) : error ? (
          <p
            role="alert"
            className="py-10 text-center text-red-700 dark:text-red-300"
          >
            {error}
          </p>
        ) : visibleCategories.length === 0 ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 italic">
            {categories.length === 0
              ? "No expense categories yet. Choose a starter template or add a custom category above."
              : `No categories match “${query}”.`}
          </p>
        ) : (
          <div className="space-y-4">
            {visibleCategories.map((cat, index) => {
              const usage = Number(cat.usage_count ?? 0);
              const isEditing = editingId === cat.id;

              return (
                <div
                  key={cat.id}
                  className={`${rowCardClass} ${cat.is_active ? "" : "opacity-70"}`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {canReorder && (
                      <div className="flex flex-col gap-1 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => moveCategory(cat.id, -1)}
                          disabled={index === 0 || isMutating}
                          aria-label={`Move ${cat.name} up`}
                          className={arrowClass}
                        >
                          <ChevronUp size={20} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveCategory(cat.id, 1)}
                          disabled={
                            index === visibleCategories.length - 1 || isMutating
                          }
                          aria-label={`Move ${cat.name} down`}
                          className={arrowClass}
                        >
                          <ChevronDown size={20} aria-hidden="true" />
                        </button>
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            autoFocus
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            aria-label={`Rename ${cat.name}`}
                            className={`${inputClass} max-w-xs`}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                saveRename(cat.id);
                              } else if (e.key === "Escape") {
                                setEditingId(null);
                              }
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => saveRename(cat.id)}
                            disabled={!editingName.trim() || isMutating}
                            className="inline-flex items-center gap-1 px-3 min-h-11 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50"
                          >
                            <Check size={16} aria-hidden="true" />
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="inline-flex items-center gap-1 px-3 min-h-11 rounded-md bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-100 text-sm font-medium"
                          >
                            <X size={16} aria-hidden="true" />
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <h3 className="font-semibold text-lg text-gray-900 dark:text-gray-100 break-words">
                          {cat.name}
                        </h3>
                      )}

                      <div className="flex flex-wrap items-center gap-2 mt-2">
                        {cat.code && (
                          <span className="px-2 py-0.5 rounded text-xs font-mono bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-600">
                            {cat.code}
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                            cat.is_active
                              ? "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200 border-green-200 dark:border-green-700"
                              : "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600"
                          }`}
                        >
                          {cat.is_active ? "Active" : "Inactive"}
                        </span>
                      </div>

                      <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
                        {usage > 0
                          ? `Used by ${usage} ${usage === 1 ? "expense" : "expenses"}`
                          : "Not used by any expense yet"}
                      </p>
                    </div>
                  </div>

                  <div className={rowActionsClass}>
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={async () => {
                        const nextActive = !cat.is_active;
                        const ok = await onUpdateCategory(cat.id, {
                          is_active: nextActive,
                        });
                        if (ok) {
                          showSuccess(
                            `Category "${cat.name}" ${nextActive ? "activated" : "deactivated"}.`,
                            "Category Updated"
                          );
                        } else {
                          showError(
                            `Could not update "${cat.name}".`,
                            "Update Failed"
                          );
                        }
                      }}
                      aria-pressed={Boolean(cat.is_active)}
                      className={rowActionClass(
                        cat.is_active
                          ? rowActionAccents.gray
                          : rowActionAccents.green
                      )}
                    >
                      {cat.is_active ? "Deactivate" : "Activate"}
                    </button>
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => startRename(cat)}
                      className={rowActionClass(rowActionAccents.yellow)}
                    >
                      <Pencil
                        size={16}
                        className="flex-shrink-0"
                        aria-hidden="true"
                      />
                      Rename
                    </button>
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => setDeletingCategory(cat)}
                      className={rowActionClass(rowActionAccents.red)}
                    >
                      <Trash2
                        size={16}
                        className="flex-shrink-0"
                        aria-hidden="true"
                      />
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <DeleteExpenseModal
        open={deletingCategory !== null}
        title="Delete Expense Category"
        itemLabel={deletingCategory?.name}
        description={
          deletingCategory
            ? `Delete “${deletingCategory.name}”? Existing expenses keep their recorded category name.`
            : ""
        }
        warning={
          deletingUsage > 0
            ? `This category is used by ${deletingUsage} active ${
                deletingUsage === 1 ? "expense" : "expenses"
              }. Consider deactivating it if you only want to hide it from new entries.`
            : null
        }
        isSubmitting={isMutating}
        errorMessage={mutationError}
        onConfirm={handleDeleteConfirm}
        onClose={() => setDeletingCategory(null)}
      />
    </div>
  );
};

export default ExpenseCategoriesPanel;
