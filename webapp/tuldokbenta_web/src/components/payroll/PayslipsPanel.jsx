// components/payroll/PayslipsPanel.jsx
import { useState } from "react";
import {
  Banknote,
  CheckCircle2,
  Eye,
  Info,
  Plus,
  Printer,
  Trash2,
  AlertTriangle,
} from "lucide-react";
import { useFeedback } from "../../context/FeedbackContext";
import { usePayProfiles } from "../../hooks/usePayProfiles";
import { useShopProfile } from "../../hooks/useShopProfile";
import { Select } from "../ui";
import {
  ADJUSTMENT_TYPE_META,
  PAYSLIP_STATUS_META,
  computeLivePreviewTotals,
  usePayslipDetail,
  usePayslips,
} from "../../hooks/usePayroll";
import { defaultAttendanceRange, manilaDateString } from "../../hooks/useAttendance";
import { formatCurrency, formatRangeLabel } from "../../utils/format";
import { pageSlice } from "../../utils/sortRows";
import Modal from "../shared/Modal";
import Pagination from "../shared/Pagination";
import PayslipDocument from "./PayslipDocument";
import PayslipPrintModal from "./PayslipPrintModal";
import {
  alertClass,
  cancelButtonClass,
  inputClass,
  labelClass,
  noticeClass,
  rowActionAccents,
  rowActionClass,
  rowActionsClass,
  rowCardClass,
  submitButtonClass,
} from "../shared/fieldStyles";

const emptyCreateForm = (defaultUserId) => {
  const { from, to } = defaultAttendanceRange(14);
  return {
    user_id: defaultUserId,
    period_start: from,
    period_end: to,
    notes: "",
  };
};

const PAYSLIPS_PER_PAGE = 15;

const PayslipsPanel = () => {
  const [userIdFilter, setUserIdFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [fromFilter, setFromFilter] = useState("");
  const [toFilter, setToFilter] = useState("");
  const [page, setPage] = useState(1);

  const { profiles: workers = [] } = usePayProfiles();
  const { shopProfile } = useShopProfile();
  const {
    payslips,
    isLoading,
    isFetching,
    error,
    mutationError,
    isPreviewing,
    isSaving,
    resetError,
    previewPayslip,
    createPayslip,
    updatePayslipStatus,
    deletePayslip,
  } = usePayslips({
    user_id: userIdFilter,
    status: statusFilter,
    from: fromFilter,
    to: toFilter,
  });

  // Create / Preview modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(null);
  const [preview, setPreview] = useState(null);
  const [selectedAdjustmentIds, setSelectedAdjustmentIds] = useState([]);
  const [allowOverlap, setAllowOverlap] = useState(false);
  const [createError, setCreateError] = useState(null);

  // View / Print modal state
  const [viewTarget, setViewTarget] = useState(null);
  const [printOpen, setPrintOpen] = useState(false);
  const {
    payslip: detailPayslip,
    adjustments: detailAdjustments,
    isLoading: isDetailLoading,
    error: detailError,
  } = usePayslipDetail(viewTarget?.id ?? null);

  // Status transition modal state (finalize / mark paid)
  const [statusModal, setStatusModal] = useState(null); // { payslip, nextStatus }
  const [postToExpenses, setPostToExpenses] = useState(false);
  const [paidDate, setPaidDate] = useState("");
  const [statusModalError, setStatusModalError] = useState(null);

  // Delete draft modal state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState("");
  const { showSuccess } = useFeedback();

  const openCreateModal = () => {
    resetError();
    setCreateError(null);
    setPreview(null);
    setSelectedAdjustmentIds([]);
    setAllowOverlap(false);
    const defaultWorker =
      userIdFilter || (workers[0] ? String(workers[0].user_id) : "");
    setForm(emptyCreateForm(defaultWorker));
    setCreateOpen(true);
  };

  const closeCreateModal = () => {
    setCreateOpen(false);
    setForm(null);
    setPreview(null);
    setSelectedAdjustmentIds([]);
    setAllowOverlap(false);
    setCreateError(null);
    resetError();
  };

  const handleFieldChange = (patch) => {
    setForm((prev) => ({ ...prev, ...patch }));
    if (
      patch.user_id !== undefined ||
      patch.period_start !== undefined ||
      patch.period_end !== undefined
    ) {
      setPreview(null);
      setSelectedAdjustmentIds([]);
      setAllowOverlap(false);
    }
    setCreateError(null);
  };

  const handleRunPreview = async () => {
    if (!form || isPreviewing) return;
    setCreateError(null);

    if (!form.user_id) {
      setCreateError("Please select a worker.");
      return;
    }
    if (!form.period_start || !form.period_end) {
      setCreateError("Both period start and period end dates are required.");
      return;
    }
    if (form.period_end < form.period_start) {
      setCreateError("Period end date must be on or after period start date.");
      return;
    }

    const sameTargetAsPreview =
      preview &&
      Number(preview.worker?.user_id) === Number(form.user_id) &&
      preview.period_start === form.period_start &&
      preview.period_end === form.period_end;

    const payload = {
      user_id: Number(form.user_id),
      period_start: form.period_start,
      period_end: form.period_end,
      ...(sameTargetAsPreview ? { adjustment_ids: selectedAdjustmentIds } : {}),
    };

    const res = await previewPayslip(payload);
    if (res.ok) {
      setPreview(res.data);
      setSelectedAdjustmentIds(res.data.selected_adjustment_ids ?? []);
      setAllowOverlap(false);
    } else {
      setCreateError(res.message);
    }
  };

  const toggleAdjustmentId = (adjId) => {
    setSelectedAdjustmentIds((prev) =>
      prev.includes(adjId) ? prev.filter((id) => id !== adjId) : [...prev, adjId]
    );
  };

  const hasOverlap = Boolean(preview?.overlap_warnings?.length > 0);
  const canCreateDraft =
    Boolean(preview) && (!hasOverlap || allowOverlap) && !isSaving && !isPreviewing;

  const handleCreateDraft = async () => {
    if (!form || !canCreateDraft) return;
    setCreateError(null);

    const payload = {
      user_id: Number(form.user_id),
      period_start: form.period_start,
      period_end: form.period_end,
      adjustment_ids: selectedAdjustmentIds,
      allow_overlap: allowOverlap,
      notes: form.notes.trim() || null,
    };

    const res = await createPayslip(payload);
    if (res.ok) {
      const workerName =
        res.data?.payslip?.full_name ||
        res.data?.payslip?.username ||
        "worker";
      showSuccess(
        `Created draft payslip #${res.data?.payslip?.id ?? ""} for ${workerName}.`,
        "Payslip Created"
      );
      closeCreateModal();
    } else {
      setCreateError(res.message);
    }
  };

  const openStatusModal = (payslip, nextStatus) => {
    resetError();
    setStatusModalError(null);
    setStatusModal({ payslip, nextStatus });
    setPostToExpenses(false);
    setPaidDate(nextStatus === "paid" ? manilaDateString() : "");
  };

  const closeStatusModal = () => {
    setStatusModal(null);
    setPostToExpenses(false);
    setPaidDate("");
    setStatusModalError(null);
    resetError();
  };

  const handleConfirmStatus = async () => {
    if (!statusModal || isSaving) return;
    setStatusModalError(null);
    const { payslip, nextStatus } = statusModal;

    const alreadyLinked = Boolean(payslip.linked_expense_id);
    const canPostExpense = !alreadyLinked && Number(payslip.net_pay) > 0;

    const payload = {
      status: nextStatus,
      post_to_expenses: canPostExpense ? Boolean(postToExpenses) : false,
      ...(nextStatus === "paid" && paidDate ? { paid_date: paidDate } : {}),
    };

    const res = await updatePayslipStatus(payslip.id, payload);
    if (res.ok) {
      const verb = nextStatus === "paid" ? "marked as Paid" : "Finalized";
      const extra = payload.post_to_expenses
        ? " and posted Net Pay to Expenses (Salary)"
        : "";
      showSuccess(
        `Payslip #${payslip.id} ${verb}${extra}.`,
        nextStatus === "paid" ? "Payslip Paid" : "Payslip Finalized"
      );
      closeStatusModal();
    } else {
      setStatusModalError(res.message);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isSaving) return;
    const res = await deletePayslip(deleteTarget.id, deleteReason);
    if (res.ok) {
      const detachedCount = res.data?.detached_adjustment_ids?.length ?? 0;
      showSuccess(
        detachedCount > 0
          ? `Draft payslip #${deleteTarget.id} deleted (${detachedCount} adjustment(s) returned to unsettled pool).`
          : `Draft payslip #${deleteTarget.id} deleted.`,
        "Draft Deleted"
      );
      setDeleteTarget(null);
      setDeleteReason("");
    }
  };

  const liveTotals = computeLivePreviewTotals(preview, selectedAdjustmentIds);
  const rangeInvalid = Boolean(fromFilter && toFilter && fromFilter > toFilter);
  const {
    rows: visiblePayslips,
    totalPages,
    page: safePage,
  } = pageSlice(payslips, page, PAYSLIPS_PER_PAGE);

  const activeDetailPayslip = detailPayslip ?? viewTarget;

  return (
    <div className="space-y-4">
      {/* Header + Action */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Generate payslips for any date range, preview daily wages, OT, and
          fold commissions, choose which adjustments to settle, and optionally
          post net pay to Expenses.
        </p>
        <button
          type="button"
          onClick={openCreateModal}
          className={`${submitButtonClass("bg-blue-600 hover:bg-blue-700")} flex items-center justify-center gap-2 whitespace-nowrap`}
        >
          <Plus size={18} aria-hidden="true" />
          New Payslip
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className={labelClass} htmlFor="payslip-filter-worker">
            Worker
          </label>
          <Select
            id="payslip-filter-worker"
            value={userIdFilter}
            onChange={(e) => {
              setUserIdFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Workers</option>
            {workers.map((w) => (
              <option key={w.user_id} value={String(w.user_id)}>
                {w.full_name || w.username}
              </option>
            ))}
          </Select>
        </div>

        <div>
          <label className={labelClass} htmlFor="payslip-filter-status">
            Status
          </label>
          <Select
            id="payslip-filter-status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="finalized">Finalized</option>
            <option value="paid">Paid</option>
          </Select>
        </div>

        <div>
          <label className={labelClass} htmlFor="payslip-filter-from">
            From Date
          </label>
          <input
            id="payslip-filter-from"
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
          <label className={labelClass} htmlFor="payslip-filter-to">
            To Date
          </label>
          <input
            id="payslip-filter-to"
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

      {/* Payslips List */}
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-gray-800 dark:text-gray-100">
            Payslips ({payslips.length})
          </h2>
          {isFetching && !isLoading && (
            <span className="text-xs text-gray-500 dark:text-gray-400">
              Refreshing…
            </span>
          )}
        </div>

        {isLoading ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading payslips…
          </p>
        ) : payslips.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400 italic">
            No payslips match the current filters.
          </p>
        ) : (
          <div className="space-y-4">
            {visiblePayslips.map((p) => {
              const workerLabel = p.full_name || p.username || `Worker #${p.user_id}`;
              const statusMeta = PAYSLIP_STATUS_META[p.status] ?? {
                label: p.status,
                badgeClass:
                  "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
              };

              return (
                <div key={p.id} className={rowCardClass}>
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-lg text-gray-900 dark:text-gray-100">
                        {workerLabel}
                      </h3>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      {p.linked_expense_id && (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
                          Posted to Expenses
                        </span>
                      )}
                      <span className="text-xs font-mono text-gray-500 dark:text-gray-400">
                        #{p.id}
                      </span>
                    </div>

                    <p className="text-sm text-gray-600 dark:text-gray-300">
                      <span className="font-medium">
                        {formatRangeLabel(p.period_start, p.period_end)}
                      </span>{" "}
                      <span className="font-mono text-xs text-gray-500 dark:text-gray-400">
                        ({p.period_start} to {p.period_end})
                      </span>
                    </p>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm pt-1">
                      <div>
                        <span className="text-xs text-gray-500 dark:text-gray-400 block">
                          Work Summary
                        </span>
                        <span className="font-medium text-gray-900 dark:text-gray-100">
                          {p.total_days}d · {p.total_ot_hours}h OT · Comm.:{" "}
                          {formatCurrency(p.total_commission ?? p.fold_commission)}
                        </span>
                        {Array.isArray(p.commission_summary) &&
                          p.commission_summary.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {p.commission_summary
                                .filter((c) => Number(c.total_units) > 0 || Number(c.total_amount) > 0)
                                .map((c) => (
                                  <span
                                    key={c.code}
                                    className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200"
                                  >
                                    {c.name}: {c.total_units} ({formatCurrency(c.total_amount)})
                                  </span>
                                ))}
                            </div>
                          )}
                      </div>
                      <div>
                        <span className="text-xs text-gray-500 dark:text-gray-400 block">
                          Gross Pay
                        </span>
                        <span className="font-semibold text-gray-900 dark:text-gray-100">
                          {formatCurrency(p.gross_pay)}
                        </span>
                      </div>
                      <div>
                        <span className="text-xs text-gray-500 dark:text-gray-400 block">
                          Add / Deduct
                        </span>
                        <span className="font-medium text-gray-800 dark:text-gray-200">
                          +{formatCurrency(p.total_additions)} / −
                          {formatCurrency(p.total_deductions)}
                        </span>
                      </div>
                      <div>
                        <span className="text-xs text-gray-500 dark:text-gray-400 block">
                          Net Pay
                        </span>
                        <span className="font-bold text-base text-blue-700 dark:text-blue-300">
                          {formatCurrency(p.net_pay)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className={rowActionsClass}>
                    <button
                      type="button"
                      onClick={() => setViewTarget(p)}
                      aria-label={`View payslip #${p.id} for ${workerLabel}`}
                      className={rowActionClass(rowActionAccents.purple)}
                    >
                      <Eye size={16} aria-hidden="true" />
                      View / Print
                    </button>

                    {p.status === "draft" && (
                      <button
                        type="button"
                        onClick={() => openStatusModal(p, "finalized")}
                        aria-label={`Finalize payslip #${p.id}`}
                        className={rowActionClass(rowActionAccents.blue)}
                      >
                        <CheckCircle2 size={16} aria-hidden="true" />
                        Finalize
                      </button>
                    )}

                    {(p.status === "draft" || p.status === "finalized") && (
                      <button
                        type="button"
                        onClick={() => openStatusModal(p, "paid")}
                        aria-label={`Mark payslip #${p.id} paid`}
                        className={rowActionClass(rowActionAccents.green)}
                      >
                        <Banknote size={16} aria-hidden="true" />
                        Mark Paid
                      </button>
                    )}

                    {p.status === "draft" && (
                      <button
                        type="button"
                        onClick={() => {
                          resetError();
                          setDeleteReason("");
                          setDeleteTarget(p);
                        }}
                        aria-label={`Delete draft payslip #${p.id}`}
                        className={rowActionClass(rowActionAccents.red)}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                        Delete Draft
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            <Pagination
              currentPage={safePage}
              totalPages={totalPages}
              onPageChange={setPage}
              totalItems={payslips.length}
              pageSize={PAYSLIPS_PER_PAGE}
            />
          </div>
        )}
      </div>

      {/* Create / Preview Payslip Modal */}
      <Modal
        open={createOpen && Boolean(form)}
        onClose={closeCreateModal}
        title="New Payslip Preview & Draft"
        accent="blue"
        size="2xl"
        variant="sheet"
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
              onClick={handleCreateDraft}
              disabled={!canCreateDraft}
              className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
            >
              {isSaving ? "Creating…" : "Create Draft Payslip"}
            </button>
          </div>
        }
      >
        {(createError || mutationError) && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {createError || mutationError}
          </div>
        )}

        {form && (
          <div className="space-y-5">
            {/* Period & Worker Picker */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div className="sm:col-span-2">
                <label className={labelClass} htmlFor="new-payslip-worker">
                  Worker
                </label>
                <Select
                  id="new-payslip-worker"
                  value={form.user_id}
                  onChange={(e) => handleFieldChange({ user_id: e.target.value })}
                >
                  <option value="">Select worker…</option>
                  {workers.map((w) => (
                    <option key={w.user_id} value={String(w.user_id)}>
                      {w.full_name || w.username} (@{w.username})
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className={labelClass} htmlFor="new-payslip-start">
                  Period Start
                </label>
                <input
                  id="new-payslip-start"
                  type="date"
                  value={form.period_start}
                  onChange={(e) =>
                    handleFieldChange({ period_start: e.target.value })
                  }
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="new-payslip-end">
                  Period End
                </label>
                <input
                  id="new-payslip-end"
                  type="date"
                  value={form.period_end}
                  onChange={(e) =>
                    handleFieldChange({ period_end: e.target.value })
                  }
                  className={inputClass}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleRunPreview}
                disabled={isPreviewing}
                className={submitButtonClass("bg-indigo-600 hover:bg-indigo-700")}
              >
                {isPreviewing ? "Computing Preview…" : "Preview Payslip"}
              </button>
              {!preview && (
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  Run a preview to inspect daily breakdown, fold splits, and
                  unsettled adjustments before creating the draft.
                </span>
              )}
            </div>

            {preview && (
              <div className="space-y-4 border-t border-gray-200 dark:border-gray-700 pt-4">
                {!preview.has_commission_services && !preview.has_fold_services && (
                  <div
                    role="status"
                    className={`${noticeClass} flex items-start gap-2`}
                  >
                    <Info
                      size={18}
                      className="flex-shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>
                      No services have commissions configured yet — edit
                      Services or Payroll → Commissions to enable automatic
                      commissions.
                    </span>
                  </div>
                )}

                {hasOverlap && (
                  <div
                    role="alert"
                    className="rounded-md border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950 p-3 text-sm text-red-800 dark:text-red-200 space-y-2"
                  >
                    <div className="flex items-start gap-2 font-semibold">
                      <AlertTriangle
                        size={18}
                        className="flex-shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>
                        Overlapping finalized/paid payslip period detected:
                      </span>
                    </div>
                    <ul className="list-disc list-inside text-xs space-y-0.5">
                      {preview.overlap_warnings.map((w) => (
                        <li key={w.id}>
                          Payslip #{w.id}: {w.period_start} to {w.period_end} (
                          {w.status}, {formatCurrency(w.net_pay)})
                        </li>
                      ))}
                    </ul>
                    <label className="flex items-center gap-2 min-h-11 pt-1 cursor-pointer font-medium">
                      <input
                        type="checkbox"
                        checked={allowOverlap}
                        onChange={(e) => setAllowOverlap(e.target.checked)}
                        className="h-4 w-4 rounded border-red-400 text-red-600 focus:ring-red-500"
                      />
                      <span>Create anyway (allow overlapping period)</span>
                    </label>
                  </div>
                )}

                {/* Rate Snapshots */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 p-3 text-sm">
                  <div>
                    <span className="text-xs text-gray-500 dark:text-gray-400 block">
                      Daily Rate
                    </span>
                    <span className="font-semibold text-gray-900 dark:text-gray-100">
                      {formatCurrency(preview.daily_rate_snapshot)} /day
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-gray-500 dark:text-gray-400 block">
                      OT Hourly Rate
                    </span>
                    <span className="font-semibold text-gray-900 dark:text-gray-100">
                      {formatCurrency(preview.ot_hourly_rate_snapshot)} /hr
                    </span>
                  </div>
                  {Array.isArray(preview.commission_rates_snapshot) &&
                  preview.commission_rates_snapshot.length > 0 ? (
                    preview.commission_rates_snapshot.map((cr) => (
                      <div key={cr.code}>
                        <span className="text-xs text-gray-500 dark:text-gray-400 block">
                          {cr.name} Rate
                        </span>
                        <span className="font-semibold text-gray-900 dark:text-gray-100">
                          {cr.is_enabled === false
                            ? "Disabled"
                            : cr.calc_mode === "fixed_amount"
                              ? "Per-item ₱ (Inventory)"
                              : `${formatCurrency(cr.rate)} /${cr.unit_label}`}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div>
                      <span className="text-xs text-gray-500 dark:text-gray-400 block">
                        Fold Rate
                      </span>
                      <span className="font-semibold text-gray-900 dark:text-gray-100">
                        {formatCurrency(preview.fold_rate_snapshot)} /fold
                      </span>
                    </div>
                  )}
                </div>

                {/* Itemized Commissions Summary */}
                {Array.isArray(preview.commission_summary) &&
                  preview.commission_summary.length > 0 && (
                    <div className="rounded-lg border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/50 dark:bg-indigo-950/30 p-3 space-y-1.5 text-sm">
                      <div className="font-semibold text-indigo-900 dark:text-indigo-200">
                        Commissions Breakdown
                      </div>
                      <ul className="space-y-1">
                        {preview.commission_summary.map((c) => (
                          <li
                            key={c.code}
                            className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm"
                          >
                            <span className="text-gray-800 dark:text-gray-200">
                              <strong>{c.name}</strong>{" "}
                              {c.calc_mode === "fixed_amount"
                                ? "(per-item share)"
                                : `(${c.total_units} ${c.unit_label} × ${formatCurrency(c.rate)})`}
                              {c.split_mode === "manual" && (
                                <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                                  manual
                                </span>
                              )}
                            </span>
                            <span className="font-semibold text-gray-900 dark:text-gray-100">
                              {formatCurrency(c.total_amount)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                {/* Daily Breakdown */}
                <div>
                  <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100 mb-2">
                    Daily Breakdown ({preview.daily_breakdown?.length ?? 0} day
                    {preview.daily_breakdown?.length === 1 ? "" : "s"})
                  </h4>
                  {!preview.daily_breakdown ||
                  preview.daily_breakdown.length === 0 ? (
                    <p className="text-sm text-gray-500 dark:text-gray-400 italic">
                      No attendance logs recorded in this date range.
                    </p>
                  ) : (
                    <div className="overflow-x-auto border border-gray-200 dark:border-gray-700 rounded-lg">
                      <table className="min-w-full text-xs sm:text-sm divide-y divide-gray-200 dark:divide-gray-700">
                        <thead className="bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200">
                          <tr>
                            <th className="px-3 py-2 text-left font-medium">
                              Date
                            </th>
                            <th className="px-3 py-2 text-right font-medium">
                              Day Fraction
                            </th>
                            <th className="px-3 py-2 text-right font-medium">
                              OT hrs
                            </th>
                            <th className="px-3 py-2 text-right font-medium">
                              Commissions Breakdown
                            </th>
                            <th className="px-3 py-2 text-right font-medium">
                              Basic
                            </th>
                            <th className="px-3 py-2 text-right font-medium">
                              OT
                            </th>
                            <th className="px-3 py-2 text-right font-medium">
                              Comm. Total
                            </th>
                            <th className="px-3 py-2 text-right font-medium">
                              Day Total
                            </th>
                          </tr>
                        </thead>
                        <tbody className="bg-white dark:bg-gray-900/60 text-gray-800 dark:text-gray-100 divide-y divide-gray-200 dark:divide-gray-700">
                          {preview.daily_breakdown.map((row) => (
                            <tr
                              key={`${row.work_date}-${row.attendance_id ?? ""}`}
                              className="hover:bg-gray-50 dark:hover:bg-gray-800/70 transition-colors"
                            >
                              <td className="px-3 py-2 font-mono text-gray-900 dark:text-gray-100 whitespace-nowrap">
                                {row.work_date}
                              </td>
                              <td className="px-3 py-2 text-right">
                                {row.day_fraction}
                              </td>
                              <td className="px-3 py-2 text-right">
                                {row.ot_hours}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                {Array.isArray(row.commissions) &&
                                row.commissions.length > 0 ? (
                                  <div className="space-y-0.5 text-xs">
                                    {row.commissions.map((c) => (
                                      <div key={c.code}>
                                        <span className="font-medium text-gray-900 dark:text-gray-100">
                                          {c.name}:
                                        </span>{" "}
                                        {c.split_mode === "manual" ? (
                                          <span>
                                            {c.calc_mode === "fixed_amount"
                                              ? `${formatCurrency(c.effective_units)} (manual)`
                                              : `${c.effective_units} (manual)`}
                                          </span>
                                        ) : c.calc_mode === "fixed_amount" ? (
                                          <span>
                                            {formatCurrency(c.shop_day_units)} /{" "}
                                            {c.eligible_count} →{" "}
                                            <span className="font-semibold text-gray-900 dark:text-white">
                                              {formatCurrency(c.effective_units)}
                                            </span>
                                          </span>
                                        ) : (
                                          <span>
                                            {c.shop_day_units} /{" "}
                                            {c.eligible_count} →{" "}
                                            <span className="font-semibold text-gray-900 dark:text-white">
                                              {c.effective_units}
                                            </span>
                                          </span>
                                        )}
                                        {c.override !== null &&
                                          c.override !== undefined &&
                                          c.split_mode !== "manual" && (
                                            <span className="ml-1 text-[10px] text-amber-700 dark:text-amber-300">
                                              (ovr)
                                            </span>
                                          )}{" "}
                                        <span className="text-gray-500 dark:text-gray-400">
                                          · {formatCurrency(c.amount)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <>
                                    {row.shop_day_folds} / {row.on_duty_count} →{" "}
                                    <span className="font-semibold text-gray-900 dark:text-white">
                                      {row.effective_fold_share}
                                    </span>
                                  </>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                {formatCurrency(row.basic_pay)}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                {formatCurrency(row.ot_pay)}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                {formatCurrency(
                                  row.day_commission_total ?? row.fold_commission
                                )}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold text-gray-900 dark:text-white whitespace-nowrap">
                                {formatCurrency(row.day_total)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-gray-50 dark:bg-gray-800/90 text-gray-900 dark:text-white font-semibold border-t border-gray-200 dark:border-gray-700">
                          <tr>
                            <td className="px-3 py-2 text-left">Total</td>
                            <td className="px-3 py-2 text-right">
                              {preview.total_days}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {preview.total_ot_hours}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {Array.isArray(preview.commission_summary) &&
                              preview.commission_summary.length > 0
                                ? `${preview.commission_summary.length} type${preview.commission_summary.length === 1 ? "" : "s"}`
                                : `${preview.total_folds} folds`}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {formatCurrency(preview.basic_pay)}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {formatCurrency(preview.ot_pay)}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {formatCurrency(
                                preview.total_commission ?? preview.fold_commission
                              )}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {formatCurrency(preview.gross_pay)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>

                {/* Unsettled Adjustments ("2 gives" checkbox selection) */}
                <div>
                  <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100 mb-2">
                    Unsettled Adjustments &amp; Cash Advances (
                    {preview.available_adjustments?.length ?? 0})
                  </h4>
                  {!preview.available_adjustments ||
                  preview.available_adjustments.length === 0 ? (
                    <p className="text-sm text-gray-500 dark:text-gray-400 italic">
                      No unsettled adjustments for this worker.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {preview.available_adjustments.map((adj) => {
                        const meta = ADJUSTMENT_TYPE_META[adj.type] ?? {
                          label: adj.type,
                          isAddition: false,
                          badgeClass:
                            "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
                        };
                        const checked = selectedAdjustmentIds.includes(adj.id);
                        return (
                          <label
                            key={adj.id}
                            className="flex items-center justify-between gap-3 min-h-11 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800/60 cursor-pointer"
                          >
                            <span className="flex items-center gap-3 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleAdjustmentId(adj.id)}
                                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                              />
                              <span className="flex flex-wrap items-center gap-2 text-sm">
                                <span className="font-mono text-xs text-gray-500 dark:text-gray-400">
                                  {adj.adjustment_date}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-xs font-medium ${meta.badgeClass}`}
                                >
                                  {meta.label}
                                </span>
                                {adj.notes && (
                                  <span className="text-gray-700 dark:text-gray-200">
                                    {adj.notes}
                                  </span>
                                )}
                              </span>
                            </span>
                            <span
                              className={`font-semibold text-sm whitespace-nowrap ${
                                meta.isAddition
                                  ? "text-green-700 dark:text-green-400"
                                  : "text-red-700 dark:text-red-400"
                              }`}
                            >
                              {meta.isAddition ? "+" : "−"}
                              {formatCurrency(adj.amount)}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Live Computed Totals */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 p-3 text-sm">
                  <div>
                    <span className="text-xs text-gray-500 dark:text-gray-400 block">
                      Gross Pay
                    </span>
                    <span className="font-semibold text-base text-gray-900 dark:text-gray-100">
                      {formatCurrency(preview.gross_pay)}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-gray-500 dark:text-gray-400 block">
                      Additions
                    </span>
                    <span className="font-semibold text-base text-green-700 dark:text-green-400">
                      +{formatCurrency(liveTotals.total_additions)}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-gray-500 dark:text-gray-400 block">
                      Deductions
                    </span>
                    <span className="font-semibold text-base text-red-700 dark:text-red-400">
                      −{formatCurrency(liveTotals.total_deductions)}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-gray-500 dark:text-gray-400 block">
                      Net Pay
                    </span>
                    <span
                      data-testid="preview-net-pay"
                      className="font-bold text-lg text-blue-700 dark:text-blue-300"
                    >
                      {formatCurrency(liveTotals.net_pay)}
                    </span>
                  </div>
                </div>

                <div>
                  <label className={labelClass} htmlFor="new-payslip-notes">
                    Notes (optional)
                  </label>
                  <input
                    id="new-payslip-notes"
                    type="text"
                    maxLength={500}
                    value={form.notes}
                    onChange={(e) =>
                      handleFieldChange({ notes: e.target.value })
                    }
                    placeholder="Optional payout notes"
                    className={inputClass}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* View / Printable Payslip Modal */}
      <Modal
        open={Boolean(viewTarget)}
        onClose={() => {
          setPrintOpen(false);
          setViewTarget(null);
        }}
        title={
          activeDetailPayslip
            ? `Payslip #${activeDetailPayslip.id} · ${
                activeDetailPayslip.full_name || activeDetailPayslip.username
              }`
            : "Payslip Details"
        }
        accent="purple"
        size="2xl"
        variant="sheet"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-3 print:hidden">
            <button
              type="button"
              disabled={isDetailLoading && !detailPayslip}
              onClick={() => setPrintOpen(true)}
              className={`${submitButtonClass("bg-purple-600 hover:bg-purple-700")} flex items-center justify-center gap-2`}
            >
              <Printer size={18} aria-hidden="true" />
              Print Payslip
            </button>
            <button
              type="button"
              onClick={() => {
                setPrintOpen(false);
                setViewTarget(null);
              }}
              className={cancelButtonClass}
            >
              Close
            </button>
          </div>
        }
      >
        {detailError && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {detailError}
          </div>
        )}
        {isDetailLoading && !detailPayslip ? (
          <p className="py-8 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading payslip details…
          </p>
        ) : (
          <PayslipDocument
            payslip={activeDetailPayslip}
            adjustments={detailAdjustments}
          />
        )}
      </Modal>

      <PayslipPrintModal
        open={printOpen && Boolean(activeDetailPayslip)}
        onClose={() => setPrintOpen(false)}
        payslip={activeDetailPayslip}
        adjustments={detailAdjustments}
        shop={shopProfile}
      />

      {/* Finalize / Mark Paid Confirmation Modal */}
      <Modal
        open={Boolean(statusModal)}
        onClose={closeStatusModal}
        title={
          statusModal?.nextStatus === "paid"
            ? "Mark Payslip Paid"
            : "Finalize Payslip"
        }
        accent={statusModal?.nextStatus === "paid" ? "green" : "blue"}
        size="md"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
            <button
              type="button"
              onClick={closeStatusModal}
              className={cancelButtonClass}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmStatus}
              disabled={isSaving}
              className={submitButtonClass(
                statusModal?.nextStatus === "paid"
                  ? "bg-green-600 hover:bg-green-700"
                  : "bg-blue-600 hover:bg-blue-700"
              )}
            >
              {isSaving
                ? "Updating…"
                : statusModal?.nextStatus === "paid"
                  ? "Confirm Mark Paid"
                  : "Confirm Finalize"}
            </button>
          </div>
        }
      >
        {(statusModalError || mutationError) && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {statusModalError || mutationError}
          </div>
        )}

        {statusModal && (
          <div className="space-y-4">
            <p className="text-sm text-gray-700 dark:text-gray-200">
              {statusModal.nextStatus === "paid"
                ? "Mark"
                : "Finalize"}{" "}
              payslip <strong>#{statusModal.payslip.id}</strong> for{" "}
              <strong>
                {statusModal.payslip.full_name || statusModal.payslip.username}
              </strong>{" "}
              ({statusModal.payslip.period_start} to{" "}
              {statusModal.payslip.period_end})
              {statusModal.nextStatus === "paid" ? " as Paid" : ""}? Net Pay:{" "}
              <strong>{formatCurrency(statusModal.payslip.net_pay)}</strong>.
            </p>

            {statusModal.nextStatus === "paid" && (
              <div>
                <label className={labelClass} htmlFor="payslip-paid-date">
                  Paid Date (optional)
                </label>
                <input
                  id="payslip-paid-date"
                  type="date"
                  value={paidDate}
                  onChange={(e) => setPaidDate(e.target.value)}
                  className={inputClass}
                />
              </div>
            )}

            {statusModal.payslip.linked_expense_id ? (
              <div className="rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                Already posted to Expenses (Expense #
                {statusModal.payslip.linked_expense_id}).
              </div>
            ) : Number(statusModal.payslip.net_pay) <= 0 ? (
              <div className={noticeClass}>
                <label className="flex items-start gap-2.5 opacity-60 cursor-not-allowed">
                  <input
                    type="checkbox"
                    disabled
                    checked={false}
                    className="mt-0.5 h-4 w-4 rounded border-gray-300"
                  />
                  <span className="text-sm">
                    <span className="font-medium block">
                      Post Net Pay to Expenses (Salary)
                    </span>
                    <span className="text-xs block mt-0.5">
                      Unavailable when Net Pay is ₱0.00 or less.
                    </span>
                  </span>
                </label>
              </div>
            ) : (
              <label className="flex items-start gap-3 min-h-11 p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={postToExpenses}
                  onChange={(e) => setPostToExpenses(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-sm text-gray-800 dark:text-gray-200">
                  <span className="font-medium block">
                    Post Net Pay to Expenses (Salary)
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    Records {formatCurrency(statusModal.payslip.net_pay)} under
                    Salary expenses using{" "}
                    {statusModal.nextStatus === "paid" && paidDate
                      ? paidDate
                      : statusModal.payslip.period_end}
                    .
                  </span>
                </span>
              </label>
            )}
          </div>
        )}
      </Modal>

      {/* Delete Draft Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Draft Payslip"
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
              {isSaving ? "Deleting…" : "Delete Draft"}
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
              Soft-delete draft payslip <strong>#{deleteTarget.id}</strong> for{" "}
              <strong>
                {deleteTarget.full_name || deleteTarget.username}
              </strong>{" "}
              ({deleteTarget.period_start} to {deleteTarget.period_end})?
            </p>
            <p className="text-xs text-gray-600 dark:text-gray-300 rounded-md bg-gray-50 dark:bg-gray-800 p-2.5 border border-gray-200 dark:border-gray-700">
              Any settled adjustments or cash advances attached to this draft
              will automatically return to the unsettled pool.
            </p>
            <div>
              <label className={labelClass} htmlFor="payslip-delete-reason">
                Reason (optional)
              </label>
              <input
                id="payslip-delete-reason"
                type="text"
                maxLength={255}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="e.g., Recomputing period"
                className={inputClass}
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default PayslipsPanel;
