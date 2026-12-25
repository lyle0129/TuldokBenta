// components/payroll/AdjustmentsPanel.jsx
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useFeedback } from "../../context/FeedbackContext";
import { usePayProfiles } from "../../hooks/usePayProfiles";
import { ADJUSTMENT_TYPE_META, usePayrollAdjustments } from "../../hooks/usePayroll";
import { manilaDateString } from "../../hooks/useAttendance";
import { formatCurrency } from "../../utils/format";
import { pageSlice } from "../../utils/sortRows";
import Modal from "../shared/Modal";
import Pagination from "../shared/Pagination";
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
} from "../shared/fieldStyles";

const emptyFormFor = (defaultUserId, today) => ({
  user_id: defaultUserId,
  adjustment_date: today,
  type: "cash_advance",
  amount: "",
  notes: "",
  post_to_expenses: false,
});

const ADJUSTMENTS_PER_PAGE = 15;

const AdjustmentsPanel = () => {
  const [userIdFilter, setUserIdFilter] = useState("");
  const [settledFilter, setSettledFilter] = useState("all");
  const [fromFilter, setFromFilter] = useState("");
  const [toFilter, setToFilter] = useState("");
  const [page, setPage] = useState(1);

  const { profiles: workers = [] } = usePayProfiles();
  const {
    adjustments,
    isLoading,
    isFetching,
    error,
    mutationError,
    isSaving,
    resetError,
    createAdjustment,
    deleteAdjustment,
  } = usePayrollAdjustments({
    user_id: userIdFilter,
    settled: settledFilter,
    from: fromFilter,
    to: toFilter,
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState(null);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState("");
  const { showSuccess } = useFeedback();

  const openCreateModal = () => {
    resetError();
    setFormError(null);
    const defaultWorker =
      userIdFilter || (workers[0] ? String(workers[0].user_id) : "");
    setForm(emptyFormFor(defaultWorker, manilaDateString()));
    setCreateOpen(true);
  };

  const closeCreateModal = () => {
    setCreateOpen(false);
    setForm(null);
    setFormError(null);
    resetError();
  };

  const handleSave = async (e) => {
    e?.preventDefault();
    if (!form || isSaving) return;
    setFormError(null);

    if (!form.user_id) {
      setFormError("Please select a worker.");
      return;
    }
    if (!form.adjustment_date) {
      setFormError("Adjustment date is required.");
      return;
    }
    const amt = Number(form.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormError("Amount must be greater than 0.");
      return;
    }

    const payload = {
      user_id: Number(form.user_id),
      adjustment_date: form.adjustment_date,
      type: form.type,
      amount: Math.round(amt * 100) / 100,
      notes: form.notes.trim() || null,
      ...(form.type === "cash_advance"
        ? { post_to_expenses: Boolean(form.post_to_expenses) }
        : {}),
    };

    const res = await createAdjustment(payload);
    if (res.ok) {
      showSuccess(
        payload.post_to_expenses
          ? "Cash advance logged and posted to Expenses (Salary)."
          : "Payroll adjustment logged.",
        "Adjustment Logged"
      );
      closeCreateModal();
    } else {
      setFormError(res.message);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isSaving) return;
    const res = await deleteAdjustment(deleteTarget.id, deleteReason);
    if (res.ok) {
      showSuccess("Unsettled adjustment deleted.", "Adjustment Deleted");
      setDeleteTarget(null);
      setDeleteReason("");
    }
  };

  const rangeInvalid = Boolean(fromFilter && toFilter && fromFilter > toFilter);
  const {
    rows: visibleAdjustments,
    totalPages,
    page: safePage,
  } = pageSlice(adjustments, page, ADJUSTMENTS_PER_PAGE);

  return (
    <div className="space-y-4">
      {/* Header + Action */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Track cash advances (CA), cashier shortages, bonuses, and other
          deductions. Unsettled entries can be attached to future payslips
          individually (supporting &ldquo;2 gives&rdquo;).
        </p>
        <button
          type="button"
          onClick={openCreateModal}
          className={`${submitButtonClass("bg-blue-600 hover:bg-blue-700")} flex items-center justify-center gap-2 whitespace-nowrap`}
        >
          <Plus size={18} aria-hidden="true" />
          Log Adjustment / CA
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className={labelClass} htmlFor="adj-filter-worker">
            Worker
          </label>
          <select
            id="adj-filter-worker"
            value={userIdFilter}
            onChange={(e) => {
              setUserIdFilter(e.target.value);
              setPage(1);
            }}
            className={inputClass}
          >
            <option value="">All Workers</option>
            {workers.map((w) => (
              <option key={w.user_id} value={String(w.user_id)}>
                {w.full_name || w.username}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className={labelClass} htmlFor="adj-filter-settled">
            Status
          </label>
          <select
            id="adj-filter-settled"
            value={settledFilter}
            onChange={(e) => {
              setSettledFilter(e.target.value);
              setPage(1);
            }}
            className={inputClass}
          >
            <option value="all">All</option>
            <option value="unsettled">Unsettled</option>
            <option value="settled">Settled</option>
          </select>
        </div>

        <div>
          <label className={labelClass} htmlFor="adj-filter-from">
            From Date
          </label>
          <input
            id="adj-filter-from"
            type="date"
            value={fromFilter}
            onChange={(e) => {
              setFromFilter(e.target.value);
              setPage(1);
            }}
            className={inputClass}
          />
        </div>

        <div>
          <label className={labelClass} htmlFor="adj-filter-to">
            To Date
          </label>
          <input
            id="adj-filter-to"
            type="date"
            value={toFilter}
            onChange={(e) => {
              setToFilter(e.target.value);
              setPage(1);
            }}
            className={inputClass}
          />
        </div>
      </div>

      {(error || rangeInvalid) && (
        <div role="alert" className={alertClass}>
          {rangeInvalid
            ? "From Date must be on or before To Date."
            : error}
        </div>
      )}

      {/* Adjustments List */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-gray-800 dark:text-gray-100">
            Adjustments &amp; Cash Advances ({adjustments.length})
          </h2>
          {isFetching && !isLoading && (
            <span className="text-xs text-gray-500 dark:text-gray-400">
              Refreshing…
            </span>
          )}
        </div>

        {isLoading ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading payroll adjustments…
          </p>
        ) : adjustments.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400 italic">
            No payroll adjustments match the current filters.
          </p>
        ) : (
          <div className="space-y-3">
            {visibleAdjustments.map((adj) => {
              const workerLabel = adj.full_name || adj.username || `Worker #${adj.user_id}`;
              const meta = ADJUSTMENT_TYPE_META[adj.type] ?? {
                label: adj.type,
                isAddition: false,
                badgeClass:
                  "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
              };
              const isSettled =
                adj.payslip_id !== null && adj.payslip_id !== undefined;

              return (
                <div key={adj.id} className={rowCardClass}>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-gray-900 dark:text-gray-100">
                        {adj.adjustment_date}
                      </span>
                      <span className="font-semibold text-gray-900 dark:text-gray-100">
                        {workerLabel}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {isSettled ? (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200">
                          Attached to Payslip #{adj.payslip_id}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                          Unsettled
                        </span>
                      )}
                      {adj.linked_expense_id && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
                          Posted to Expenses
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-baseline gap-3">
                      <span
                        className={`text-base font-bold ${
                          meta.isAddition
                            ? "text-green-700 dark:text-green-400"
                            : "text-red-700 dark:text-red-400"
                        }`}
                      >
                        {meta.isAddition ? "+" : "−"}
                        {formatCurrency(adj.amount)}
                      </span>
                      {adj.notes && (
                        <span className="text-sm text-gray-600 dark:text-gray-300">
                          {adj.notes}
                        </span>
                      )}
                    </div>
                  </div>

                  {!isSettled && (
                    <div className={rowActionsClass}>
                      <button
                        type="button"
                        onClick={() => {
                          resetError();
                          setDeleteReason("");
                          setDeleteTarget(adj);
                        }}
                        aria-label={`Delete adjustment ${adj.id} for ${workerLabel}`}
                        className={rowActionClass(rowActionAccents.red)}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <Pagination
              currentPage={safePage}
              totalPages={totalPages}
              onPageChange={setPage}
              totalItems={adjustments.length}
              pageSize={ADJUSTMENTS_PER_PAGE}
            />
          </div>
        )}
      </div>

      {/* Create Adjustment Modal */}
      <Modal
        open={createOpen && Boolean(form)}
        onClose={closeCreateModal}
        title="Log Adjustment / Cash Advance"
        accent="blue"
        size="md"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
            <button
              type="button"
              onClick={closeCreateModal}
              className={cancelButtonClass}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
            >
              {isSaving ? "Saving…" : "Save Adjustment"}
            </button>
          </div>
        }
      >
        {(formError || mutationError) && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {formError || mutationError}
          </div>
        )}

        {form && (
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className={labelClass} htmlFor="adj-form-worker">
                Worker
              </label>
              <select
                id="adj-form-worker"
                value={form.user_id}
                onChange={(e) => setForm({ ...form, user_id: e.target.value })}
                className={inputClass}
              >
                <option value="">Select worker…</option>
                {workers.map((w) => (
                  <option key={w.user_id} value={String(w.user_id)}>
                    {w.full_name || w.username} (@{w.username})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass} htmlFor="adj-form-date">
                  Adjustment Date
                </label>
                <input
                  id="adj-form-date"
                  type="date"
                  value={form.adjustment_date}
                  onChange={(e) =>
                    setForm({ ...form, adjustment_date: e.target.value })
                  }
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="adj-form-type">
                  Type
                </label>
                <select
                  id="adj-form-type"
                  value={form.type}
                  onChange={(e) => {
                    const nextType = e.target.value;
                    setForm({
                      ...form,
                      type: nextType,
                      post_to_expenses:
                        nextType === "cash_advance"
                          ? form.post_to_expenses
                          : false,
                    });
                  }}
                  className={inputClass}
                >
                  <option value="cash_advance">Cash Advance (CA)</option>
                  <option value="shortage">Cashier Shortage</option>
                  <option value="bonus">Bonus</option>
                  <option value="other_deduction">Other Deduction</option>
                </select>
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="adj-form-amount">
                Amount (₱)
              </label>
              <input
                id="adj-form-amount"
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                placeholder="0.00"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="adj-form-notes">
                Notes (optional)
              </label>
              <input
                id="adj-form-notes"
                type="text"
                maxLength={500}
                placeholder="e.g., Mid-week CA give 1 of 2"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className={inputClass}
              />
            </div>

            {form.type === "cash_advance" && (
              <label className="flex items-start gap-3 min-h-11 p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.post_to_expenses}
                  onChange={(e) =>
                    setForm({ ...form, post_to_expenses: e.target.checked })
                  }
                  className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-sm text-gray-800 dark:text-gray-200">
                  <span className="font-medium block">
                    Post Cash Advance to Expenses (Salary)
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    Records the cash handed out today under the shop&apos;s Salary
                    expense category so payday net-pay posting won&apos;t double-count it.
                  </span>
                </span>
              </label>
            )}
          </form>
        )}
      </Modal>

      {/* Soft Delete Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Unsettled Adjustment"
        accent="red"
        size="sm"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className={cancelButtonClass}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              disabled={isSaving}
              className={submitButtonClass("bg-red-600 hover:bg-red-700")}
            >
              {isSaving ? "Deleting…" : "Delete"}
            </button>
          </div>
        }
      >
        {mutationError && (
          <div role="alert" className={`${alertClass} mb-3`}>
            {mutationError}
          </div>
        )}
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-sm text-gray-700 dark:text-gray-200">
              Soft-delete{" "}
              <strong>
                {ADJUSTMENT_TYPE_META[deleteTarget.type]?.label ??
                  deleteTarget.type}
              </strong>{" "}
              ({formatCurrency(deleteTarget.amount)}) for{" "}
              <strong>
                {deleteTarget.full_name || deleteTarget.username}
              </strong>{" "}
              on <span className="font-mono">{deleteTarget.adjustment_date}</span>?
            </p>
            <div>
              <label className={labelClass} htmlFor="adj-delete-reason">
                Reason (optional)
              </label>
              <input
                id="adj-delete-reason"
                type="text"
                maxLength={255}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="e.g., Duplicate entry"
                className={inputClass}
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default AdjustmentsPanel;
