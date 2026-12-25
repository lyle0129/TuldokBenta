// pages/TeamWorkers.jsx
import { useEffect, useMemo, useState } from "react";
import { Clock, KeyRound, Pencil, Plus } from "lucide-react";
import { useTeamWorkers } from "../hooks/useTeamWorkers";
import { useFeedback } from "../context/FeedbackContext";
import { useActiveShop } from "../hooks/useActiveShop";
import SearchInput from "../components/shared/SearchInput";
import ConfirmDialog from "../components/shared/ConfirmDialog";
import FilterTabs from "../components/shared/FilterTabs";
import SortControl from "../components/shared/SortControl";
import Pagination from "../components/shared/Pagination";
import Modal from "../components/shared/Modal";
import PasswordOnce, { PasswordField } from "../components/admin/PasswordOnce";
import KioskWorkersModal from "../components/admin/KioskWorkersModal";
import ResetPasswordModal from "../components/admin/ResetPasswordModal";
import { generatePassword } from "../utils/generatePassword";
import { sortRows, pageSlice } from "../utils/sortRows";
import {
  alertClass,
  cancelButtonClass,
  inputClass,
  labelClass,
  rowActionAccents,
  rowActionClass,
  rowActionsClass,
  rowCardClass,
  submitButtonClass,
} from "../components/shared/fieldStyles";

const WORKERS_PER_PAGE = 10;

const STATUS_OPTIONS = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

const SORT_FIELDS = [
  { value: "name", label: "Name", get: (u) => u.full_name || u.username },
  { value: "username", label: "Username", get: (u) => u.username },
  { value: "status", label: "Status", get: (u) => Boolean(u.is_active) },
  { value: "last_login", label: "Last sign-in", get: (u) => u.last_login_at },
];

const normalizeUsername = (value) => String(value ?? "").trim().toLowerCase();

const emptyWorkerForm = () => ({
  full_name: "",
  username: "",
  password: generatePassword(),
});

const AddWorkerModal = ({
  open,
  onClose,
  onSubmit,
  existingUsernames = [],
  isSubmitting = false,
  errorMessage = null,
}) => {
  const [form, setForm] = useState(emptyWorkerForm);
  const [created, setCreated] = useState(null);

  useEffect(() => {
    if (open) {
      setForm(emptyWorkerForm());
      setCreated(null);
    }
  }, [open]);

  const username = normalizeUsername(form.username);
  const fullName = form.full_name.trim();
  const duplicate = existingUsernames.includes(username);
  const isValid =
    username !== "" &&
    username.length <= 50 &&
    fullName !== "" &&
    form.password.length >= 8 &&
    !duplicate;

  const submit = async () => {
    if (!isValid || isSubmitting) return;
    const ok = await onSubmit({
      username,
      full_name: fullName,
      password: form.password,
    });
    if (ok) setCreated({ username, password: form.password });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={created ? "Worker Account Created" : "New Worker"}
      accent={created ? "green" : "blue"}
      size="lg"
      variant="sheet"
      footer={
        created ? (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className={submitButtonClass("bg-green-600 hover:bg-green-700")}
            >
              Done
            </button>
          </div>
        ) : (
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
            <button type="button" onClick={onClose} className={cancelButtonClass}>
              Cancel
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={!isValid || isSubmitting}
              className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
            >
              {isSubmitting ? "Creating…" : "Create Worker"}
            </button>
          </div>
        )
      }
    >
      {created ? (
        <PasswordOnce password={created.password} username={created.username} />
      ) : (
        <>
          {errorMessage && (
            <div role="alert" className={`${alertClass} mb-4`}>
              {errorMessage}
            </div>
          )}

          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div>
              <label className={labelClass} htmlFor="add-worker-name">
                Full Name
              </label>
              <input
                id="add-worker-name"
                type="text"
                autoFocus
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                placeholder="e.g. Ada Reyes"
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="add-worker-username">
                Username
              </label>
              <input
                id="add-worker-username"
                type="text"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                placeholder="e.g. ada"
                className={`${inputClass} font-mono`}
                autoComplete="off"
              />
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Lowercased, and fixed once saved. The account is created as a
                worker assigned to this shop.
              </p>
              {duplicate && (
                <p className="text-sm text-orange-700 dark:text-orange-300 mt-1">
                  “{username}” is already in this shop&rsquo;s worker list.
                </p>
              )}
            </div>

            <PasswordField
              id="add-worker-password"
              label="Initial Password"
              value={form.password}
              onChange={(password) => setForm({ ...form, password })}
            />
          </form>
        </>
      )}
    </Modal>
  );
};

const EditWorkerModal = ({
  worker,
  onClose,
  onSubmit,
  isSubmitting = false,
  errorMessage = null,
}) => {
  const [fullName, setFullName] = useState("");

  useEffect(() => {
    if (worker) setFullName(worker.full_name ?? "");
  }, [worker]);

  if (!worker) return null;

  const trimmed = fullName.trim();
  const isValid = trimmed !== "";

  const submit = () => {
    if (!isValid || isSubmitting) return;
    onSubmit(worker.id, { full_name: trimmed });
  };

  return (
    <Modal
      open={Boolean(worker)}
      onClose={onClose}
      title={`Edit ${worker.username}`}
      accent="yellow"
      size="md"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
          <button type="button" onClick={onClose} className={cancelButtonClass}>
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!isValid || isSubmitting}
            className={submitButtonClass("bg-yellow-600 hover:bg-yellow-700")}
          >
            {isSubmitting ? "Saving…" : "Save Changes"}
          </button>
        </div>
      }
    >
      {errorMessage && (
        <div role="alert" className={`${alertClass} mb-4`}>
          {errorMessage}
        </div>
      )}

      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div>
          <label className={labelClass} htmlFor="edit-worker-name">
            Full Name
          </label>
          <input
            id="edit-worker-name"
            type="text"
            autoFocus
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className={inputClass}
          />
        </div>

        <div>
          <label className={labelClass} htmlFor="edit-worker-username">
            Username
          </label>
          <input
            id="edit-worker-username"
            type="text"
            value={worker.username}
            readOnly
            disabled
            className={`${inputClass} font-mono opacity-60 cursor-not-allowed`}
          />
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            Fixed — the audit log names this account by it.
          </p>
        </div>
      </form>
    </Modal>
  );
};

/**
 * Shop-scoped worker management screen for managers with `workers.manage`
 * (and super admins). Locked to the active shop and restricted to `worker`
 * accounts only.
 */
const TeamWorkers = () => {
  const { shop } = useActiveShop();
  const {
    workers,
    clockInCandidates,
    isLoading,
    isLoadingCandidates,
    error,
    mutationError,
    isMutating,
    resetErrors,
    createWorker,
    updateWorker,
    setWorkerKioskWorkers,
    setWorkerActive,
    resetWorkerPassword,
  } = useTeamWorkers();

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [sortBy, setSortBy] = useState("name");
  const [sortOrder, setSortOrder] = useState("asc");
  const [page, setPage] = useState(1);
  const [isAdding, setIsAdding] = useState(false);
  const [editingWorker, setEditingWorker] = useState(null);
  const [kioskWorker, setKioskWorker] = useState(null);
  const [resettingWorker, setResettingWorker] = useState(null);
  const [togglingWorker, setTogglingWorker] = useState(null);

  const candidatesById = useMemo(() => {
    const map = {};
    for (const c of clockInCandidates) {
      map[c.id] = c;
    }
    return map;
  }, [clockInCandidates]);

  const term = query.trim().toLowerCase();

  const matchingWorkers = useMemo(() => {
    const filtered = workers.filter((worker) => {
      if (status === "active" && !worker.is_active) return false;
      if (status === "inactive" && worker.is_active) return false;
      if (!term) return true;
      return (
        worker.username?.toLowerCase().includes(term) ||
        worker.full_name?.toLowerCase().includes(term)
      );
    });

    const field = SORT_FIELDS.find((f) => f.value === sortBy) ?? SORT_FIELDS[0];
    return sortRows(filtered, field.get, sortOrder);
  }, [workers, term, status, sortBy, sortOrder]);

  useEffect(() => {
    setPage(1);
  }, [term, status, sortBy, sortOrder]);

  const {
    rows: visibleWorkers,
    totalPages,
    page: safePage,
  } = pageSlice(matchingWorkers, page, WORKERS_PER_PAGE);

  const activeCount = workers.filter((w) => w.is_active).length;

  const openModal = (setter) => (worker) => {
    resetErrors();
    setter(worker);
  };

  const { showSuccess, showError } = useFeedback();

  const handleEditSave = async (id, updates) => {
    if (await updateWorker(id, updates)) {
      setEditingWorker(null);
      showSuccess("Worker updated.", "Worker Updated");
    }
  };

  const handleKioskWorkersSave = async (id, workerIds) => {
    if (await setWorkerKioskWorkers(id, workerIds)) {
      setKioskWorker(null);
      showSuccess("Time Clock workers updated.", "Time Clock Updated");
    }
  };

  const handleToggleConfirm = async () => {
    if (!togglingWorker) return;
    const label = togglingWorker.full_name || togglingWorker.username;
    const nextActive = !togglingWorker.is_active;
    const ok = await setWorkerActive(togglingWorker.id, nextActive);
    setTogglingWorker(null);
    if (ok) {
      showSuccess(
        `Worker "${label}" ${nextActive ? "reactivated" : "deactivated"}.`,
        "Worker Updated"
      );
    } else {
      showError(`Could not update worker "${label}".`, "Update Failed");
    }
  };

  const isFormOpen =
    isAdding ||
    editingWorker !== null ||
    kioskWorker !== null ||
    resettingWorker !== null;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="mb-5">
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100">
          Workers &amp; Team
        </h1>
        {shop?.name && (
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            Worker accounts assigned to{" "}
            <span className="font-semibold">{shop.name}</span>.
          </p>
        )}
      </div>

      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 mb-6 transition-colors space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Search worker name or username…"
            ariaLabel="Search workers"
            className="flex-1"
          />
          <button
            type="button"
            onClick={() => {
              resetErrors();
              setIsAdding(true);
            }}
            className="flex items-center justify-center gap-2 px-6 min-h-11 rounded-md bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-semibold transition flex-shrink-0"
          >
            <Plus size={18} aria-hidden="true" />
            New Worker
          </button>
        </div>

        <FilterTabs
          options={STATUS_OPTIONS}
          value={status}
          onChange={setStatus}
          ariaLabel="Filter workers by status"
        />

        <SortControl
          idPrefix="team-workers"
          fields={SORT_FIELDS}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onChange={(field, order) => {
            setSortBy(field);
            setSortOrder(order);
          }}
        />

        <div className="pt-1 border-t border-gray-200 dark:border-gray-700">
          <p className="text-sm text-gray-600 dark:text-gray-400 pt-3">
            <span className="font-semibold text-gray-800 dark:text-gray-100">
              {workers.length} {workers.length === 1 ? "worker" : "workers"}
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
            Loading workers…
          </p>
        ) : error ? (
          <p
            role="alert"
            className="py-10 text-center text-red-700 dark:text-red-300"
          >
            {error}
          </p>
        ) : visibleWorkers.length === 0 ? (
          <p className="text-gray-500 dark:text-gray-400 text-center italic py-8">
            {workers.length === 0
              ? "No workers yet. Create your first one above."
              : term
                ? `No workers match “${query}”.`
                : "No workers match these filters."}
          </p>
        ) : (
          <>
            <div className="space-y-4 text-gray-800 dark:text-gray-100">
              {visibleWorkers.map((worker) => {
                const kioskIds = worker.kiosk_worker_ids ?? [];
                const kioskNames = kioskIds
                  .map(
                    (id) =>
                      candidatesById[id]?.full_name ||
                      candidatesById[id]?.username
                  )
                  .filter(Boolean);

                return (
                <div
                  key={worker.id}
                  className={`${rowCardClass} ${
                    worker.is_active ? "" : "opacity-70"
                  }`}
                >
                  <div className="min-w-0">
                    <h3 className="font-semibold text-lg text-gray-900 dark:text-gray-100 break-words">
                      {worker.full_name || worker.username}
                    </h3>

                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      <span className="px-2 py-0.5 rounded text-xs font-mono bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-600">
                        {worker.username}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                          worker.is_active
                            ? "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200 border-green-200 dark:border-green-700"
                            : "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-600"
                        }`}
                      >
                        {worker.is_active ? "Active" : "Inactive"}
                      </span>
                      {worker.must_change_password && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium border bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-200 border-orange-200 dark:border-orange-700">
                          Must change password
                        </span>
                      )}
                    </div>

                    {kioskIds.length > 0 && (
                      <p className="text-xs text-blue-700 dark:text-blue-300 mt-1.5 flex items-center gap-1">
                        <Clock size={12} className="shrink-0" aria-hidden="true" />
                        <span>
                          Time Clock:{" "}
                          {kioskNames.length > 0
                            ? kioskNames.join(", ")
                            : `${kioskIds.length} ${kioskIds.length === 1 ? "worker" : "workers"}`}
                        </span>
                      </p>
                    )}
                  </div>

                  <div className={rowActionsClass}>
                    <button
                      type="button"
                      onClick={() => openModal(setEditingWorker)(worker)}
                      className={rowActionClass(rowActionAccents.yellow)}
                    >
                      <Pencil
                        size={16}
                        className="flex-shrink-0"
                        aria-hidden="true"
                      />
                      Edit
                    </button>

                    <button
                      type="button"
                      onClick={() => openModal(setKioskWorker)(worker)}
                      className={rowActionClass(rowActionAccents.blue)}
                    >
                      <Clock
                        size={16}
                        className="flex-shrink-0"
                        aria-hidden="true"
                      />
                      Time Clock
                    </button>

                    <button
                      type="button"
                      onClick={() => openModal(setResettingWorker)(worker)}
                      className={rowActionClass(rowActionAccents.purple)}
                    >
                      <KeyRound
                        size={16}
                        className="flex-shrink-0"
                        aria-hidden="true"
                      />
                      Password
                    </button>

                    <button
                      type="button"
                      onClick={() => openModal(setTogglingWorker)(worker)}
                      aria-pressed={worker.is_active}
                      className={rowActionClass(
                        worker.is_active
                          ? rowActionAccents.gray
                          : rowActionAccents.green
                      )}
                    >
                      {worker.is_active ? "Deactivate" : "Reactivate"}
                    </button>
                  </div>
                </div>
                );
              })}
            </div>

            <Pagination
              currentPage={safePage}
              totalPages={totalPages}
              onPageChange={setPage}
              totalItems={matchingWorkers.length}
              pageSize={WORKERS_PER_PAGE}
            />
          </>
        )}
      </div>

      <AddWorkerModal
        open={isAdding}
        onClose={() => setIsAdding(false)}
        onSubmit={createWorker}
        existingUsernames={workers.map((w) => w.username)}
        isSubmitting={isMutating}
        errorMessage={mutationError}
      />

      <EditWorkerModal
        worker={editingWorker}
        onClose={() => setEditingWorker(null)}
        onSubmit={handleEditSave}
        isSubmitting={isMutating}
        errorMessage={mutationError}
      />

      <KioskWorkersModal
        user={kioskWorker}
        candidates={clockInCandidates}
        isLoadingCandidates={isLoadingCandidates}
        onClose={() => setKioskWorker(null)}
        onSubmit={handleKioskWorkersSave}
        isSubmitting={isMutating}
        errorMessage={mutationError}
      />

      <ResetPasswordModal
        user={resettingWorker}
        onClose={() => setResettingWorker(null)}
        onSubmit={resetWorkerPassword}
        isSubmitting={isMutating}
        errorMessage={mutationError}
      />

      <ConfirmDialog
        open={togglingWorker !== null}
        title={
          togglingWorker?.is_active ? "Deactivate Worker" : "Reactivate Worker"
        }
        message={
          togglingWorker?.is_active
            ? `Deactivate ${togglingWorker?.username}? They are signed out and cannot sign back in until reactivated.`
            : `Reactivate ${togglingWorker?.username}? They can sign in again with their existing password.`
        }
        confirmLabel={togglingWorker?.is_active ? "Deactivate" : "Reactivate"}
        accent={togglingWorker?.is_active ? "red" : "green"}
        onConfirm={handleToggleConfirm}
        onCancel={() => setTogglingWorker(null)}
      />
    </div>
  );
};

export default TeamWorkers;
