// components/admin/KioskWorkersModal.jsx
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import Modal from "../shared/Modal";
import {
  alertClass,
  cancelButtonClass,
  inputClass,
  noticeClass,
  submitButtonClass,
} from "../shared/fieldStyles";

/**
 * Configures which worker accounts a dedicated shop/kiosk worker account
 * is allowed to clock in on the Shop Time Clock.
 */
const KioskWorkersModal = ({
  user,
  candidates = [],
  isLoadingCandidates = false,
  onClose,
  onSubmit,
  isSubmitting = false,
  errorMessage = null,
}) => {
  const [selected, setSelected] = useState([]);
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (user) {
      setSelected((user.kiosk_worker_ids ?? []).map(Number));
      setSearch("");
    }
  }, [user]);

  const eligibleCandidates = useMemo(() => {
    if (!user) return [];
    const selectedSet = new Set(selected.map(Number));
    return candidates.filter((candidate) => {
      if (Number(candidate.id) === Number(user.id)) return false;
      return Boolean(candidate.is_active) || selectedSet.has(Number(candidate.id));
    });
  }, [candidates, user, selected]);

  const filteredCandidates = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return eligibleCandidates;
    return eligibleCandidates.filter((candidate) => {
      const fullName = (candidate.full_name || "").toLowerCase();
      const username = (candidate.username || "").toLowerCase();
      return fullName.includes(term) || username.includes(term);
    });
  }, [eligibleCandidates, search]);

  if (!user) return null;

  const selectedSet = new Set(selected.map(Number));
  const activeIds = eligibleCandidates
    .filter((c) => c.is_active)
    .map((c) => Number(c.id));

  const toggleWorker = (workerId) => {
    const numericId = Number(workerId);
    setSelected((prev) =>
      prev.includes(numericId)
        ? prev.filter((id) => id !== numericId)
        : [...prev, numericId].sort((a, b) => a - b)
    );
  };

  const selectAllActive = () => {
    setSelected(Array.from(new Set(activeIds)).sort((a, b) => a - b));
  };

  const clearSelection = () => setSelected([]);

  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      title={`Time Clock Workers for ${user.username}`}
      accent="blue"
      size="md"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
          <button type="button" onClick={onClose} className={cancelButtonClass}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSubmit(user.id, selected)}
            disabled={isSubmitting || isLoadingCandidates}
            className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
          >
            {isSubmitting ? "Saving…" : "Save Time Clock List"}
          </button>
        </div>
      }
    >
      {errorMessage && (
        <div role="alert" className={`${alertClass} mb-4`}>
          {errorMessage}
        </div>
      )}

      <div className="space-y-4">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Choose which worker accounts{" "}
          <span className="font-semibold text-gray-900 dark:text-gray-100">
            {user.full_name || user.username}
          </span>{" "}
          may clock in on the Shop Time Clock.
        </p>

        {isLoadingCandidates ? (
          <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400 animate-pulse">
            Loading workers…
          </p>
        ) : eligibleCandidates.length === 0 ? (
          <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400 italic">
            No other worker accounts are available to assign.
          </p>
        ) : (
          <>
            {eligibleCandidates.length > 6 && (
              <div className="relative">
                <Search
                  size={15}
                  aria-hidden="true"
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
                />
                <input
                  type="text"
                  aria-label="Filter workers"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name or @username"
                  className={`${inputClass} pl-9`}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-gray-500 dark:text-gray-400">
                {selected.length} selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={selectAllActive}
                  disabled={activeIds.length === 0}
                  className="px-2.5 py-1 rounded border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/40 font-medium disabled:opacity-50"
                >
                  Select All Active
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  disabled={selected.length === 0}
                  className="px-2.5 py-1 rounded border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 font-medium disabled:opacity-50"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {filteredCandidates.map((candidate) => {
                const numericId = Number(candidate.id);
                const checked = selectedSet.has(numericId);
                const inputId = `kiosk-worker-${user.id}-${numericId}`;
                const displayName = candidate.full_name || candidate.username;
                return (
                  <label
                    key={numericId}
                    htmlFor={inputId}
                    className={`flex items-center gap-3 px-3 min-h-11 rounded-md border cursor-pointer transition-colors ${
                      checked
                        ? "border-blue-500 bg-blue-50 dark:bg-blue-900/30 dark:border-blue-400"
                        : "border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700/40"
                    }`}
                  >
                    <input
                      id={inputId}
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleWorker(numericId)}
                      className="w-4 h-4 accent-blue-600 flex-shrink-0"
                    />
                    <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-gray-800 dark:text-gray-100 truncate">
                        {displayName}
                        {!candidate.is_active && (
                          <span className="ml-1.5 text-xs font-normal text-gray-500 dark:text-gray-400">
                            (Inactive)
                          </span>
                        )}
                      </span>
                      <span className="text-xs font-mono text-gray-500 dark:text-gray-400 shrink-0">
                        @{candidate.username}
                      </span>
                    </div>
                  </label>
                );
              })}

              {filteredCandidates.length === 0 && (
                <p className="py-4 text-center text-sm text-gray-500 dark:text-gray-400 italic">
                  No workers match &ldquo;{search}&rdquo;.
                </p>
              )}
            </div>
          </>
        )}

        {selected.length === 0 && (
          <p className={noticeClass}>
            With no workers selected, this account will not be able to clock
            anyone in on the Shop Time Clock.
          </p>
        )}

        <p className="text-xs text-gray-500 dark:text-gray-400">
          Time Clock access checks apply immediately. The navigation link updates
          on the account&rsquo;s next sign-in or session refresh.
        </p>
      </div>
    </Modal>
  );
};

export default KioskWorkersModal;
