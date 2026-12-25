// components/payroll/CommissionsPanel.jsx
import { useState } from "react";
import { Pencil, Plus, Power, Trash2 } from "lucide-react";
import { useFeedback } from "../../context/FeedbackContext";
import { SPLIT_MODE_META, useCommissions } from "../../hooks/useCommissions";
import { formatCurrency } from "../../utils/format";
import ConfirmDialog from "../shared/ConfirmDialog";
import Modal from "../shared/Modal";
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

const EMPTY_FORM = {
  name: "",
  unit_label: "unit",
  default_rate: "0",
  split_mode: "even_on_duty",
  is_active: true,
};

const CommissionsPanel = () => {
  const {
    commissions,
    isLoading,
    isFetching,
    error,
    mutationError,
    isSaving,
    resetError,
    createCommission,
    updateCommission,
    toggleCommissionActive,
    deleteCommission,
  } = useCommissions();

  const [modalMode, setModalMode] = useState(null); // "create" | "edit" | null
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const { showSuccess, showError } = useFeedback();

  const openCreate = () => {
    resetError();
    setFormError(null);
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalMode("create");
  };

  const openEdit = (comm) => {
    resetError();
    setFormError(null);
    setEditing(comm);
    setForm({
      name: comm.name ?? "",
      unit_label: comm.unit_label ?? "unit",
      default_rate: String(comm.default_rate ?? 0),
      split_mode: comm.split_mode ?? "even_on_duty",
      is_active: comm.is_active !== false,
    });
    setModalMode("edit");
  };

  const closeModal = () => {
    setModalMode(null);
    setEditing(null);
    setFormError(null);
    resetError();
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    setFormError(null);

    const name = form.name.trim();
    const unitLabel = form.unit_label.trim();
    const defaultRate = Number(form.default_rate);

    if (!name) {
      setFormError("Commission name is required.");
      return;
    }
    if (!unitLabel) {
      setFormError("Unit label is required.");
      return;
    }
    if (!Number.isFinite(defaultRate) || defaultRate < 0) {
      setFormError("Default rate must be 0 or greater.");
      return;
    }

    const payload = {
      name,
      unit_label: unitLabel,
      default_rate: Math.round(defaultRate * 100) / 100,
      split_mode: form.split_mode,
      is_active: Boolean(form.is_active),
    };

    if (modalMode === "create") {
      const res = await createCommission(payload);
      if (res.ok) {
        showSuccess(`Created commission "${name}".`, "Commission Added");
        closeModal();
      } else {
        setFormError(res.message);
      }
    } else if (modalMode === "edit" && editing) {
      const res = await updateCommission(editing.id, payload);
      if (res.ok) {
        showSuccess(`Updated commission "${name}".`, "Commission Updated");
        closeModal();
      } else {
        setFormError(res.message);
      }
    }
  };

  const handleToggle = async (comm) => {
    if (isSaving) return;
    const res = await toggleCommissionActive(comm);
    if (res.ok) {
      const nextLabel = comm.is_active ? "paused" : "activated";
      showSuccess(
        `"${comm.name}" ${nextLabel}.`,
        comm.is_active ? "Commission Paused" : "Commission Activated"
      );
    } else {
      showError(res.message, "Update Failed");
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || isSaving) return;
    const name = deleteTarget.name;
    const res = await deleteCommission(deleteTarget.id);
    setDeleteTarget(null);
    if (res.ok) {
      showSuccess(`Deleted commission "${name}".`, "Commission Deleted");
    } else {
      showError(res.message, "Delete Failed");
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Define commission types (such as Fold, Pressing, or Delivery) for this
          shop. Link them to services in <strong>Manage → Services</strong>, or
          pause any commission anytime without losing history.
        </p>
        <button
          type="button"
          onClick={openCreate}
          className="flex items-center justify-center gap-2 px-5 min-h-11 rounded-md bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-semibold transition flex-shrink-0"
        >
          <Plus size={18} aria-hidden="true" />
          New Commission
        </button>
      </div>

      {error && (
        <div role="alert" className={alertClass}>
          {error}
        </div>
      )}

      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-gray-800 dark:text-gray-100">
            Commission Types ({commissions.length})
          </h2>
          {isFetching && !isLoading && (
            <span className="text-xs text-gray-500 dark:text-gray-400">
              Refreshing…
            </span>
          )}
        </div>

        {isLoading ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading commissions…
          </p>
        ) : commissions.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400 italic">
            No commission types configured yet. Click “New Commission” to add one.
          </p>
        ) : (
          <div className="space-y-4">
            {commissions.map((comm) => {
              const splitMeta =
                SPLIT_MODE_META[comm.split_mode] ?? SPLIT_MODE_META.even_on_duty;
              return (
                <div key={comm.id} className={rowCardClass}>
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-lg text-gray-900 dark:text-gray-100">
                        {comm.name}
                      </h3>
                      <span className="font-mono text-xs px-2 py-0.5 rounded bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                        {comm.code}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          comm.is_active
                            ? "bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200"
                            : "bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
                        }`}
                      >
                        {comm.is_active ? "Active" : "Paused"}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${splitMeta.badgeClass}`}
                      >
                        {splitMeta.shortLabel}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-gray-700 dark:text-gray-300">
                      {comm.calc_mode === "fixed_amount" ? (
                        <>
                          <span>
                            Rate:{" "}
                            <strong className="text-gray-900 dark:text-gray-100">
                              Per-item ₱ (configured in Inventory)
                            </strong>
                          </span>
                          <span>
                            Linked items:{" "}
                            <strong className="text-gray-900 dark:text-gray-100">
                              {comm.item_count ?? 0}
                            </strong>
                          </span>
                        </>
                      ) : (
                        <>
                          <span>
                            Default rate:{" "}
                            <strong className="text-gray-900 dark:text-gray-100">
                              {formatCurrency(comm.default_rate)}
                            </strong>{" "}
                            / {comm.unit_label}
                          </span>
                          <span>
                            Linked services:{" "}
                            <strong className="text-gray-900 dark:text-gray-100">
                              {comm.service_count ?? 0}
                            </strong>
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className={rowActionsClass}>
                    <button
                      type="button"
                      onClick={() => handleToggle(comm)}
                      disabled={isSaving}
                      aria-label={`${comm.is_active ? "Pause" : "Activate"} ${comm.name}`}
                      className={rowActionClass(
                        comm.is_active
                          ? rowActionAccents.blue
                          : rowActionAccents.green
                      )}
                    >
                      <Power size={15} className="flex-shrink-0" aria-hidden="true" />
                      {comm.is_active ? "Pause" : "Activate"}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(comm)}
                      aria-label={`Edit ${comm.name}`}
                      className={rowActionClass(rowActionAccents.yellow)}
                    >
                      <Pencil size={15} className="flex-shrink-0" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(comm)}
                      aria-label={`Delete ${comm.name}`}
                      className={rowActionClass(rowActionAccents.red)}
                    >
                      <Trash2 size={15} className="flex-shrink-0" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalMode !== null}
        onClose={closeModal}
        title={
          modalMode === "edit"
            ? `Edit Commission · ${editing?.name ?? ""}`
            : "New Commission Type"
        }
        accent={modalMode === "edit" ? "yellow" : "blue"}
        size="md"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
            <button type="button" onClick={closeModal} className={cancelButtonClass}>
              Cancel
            </button>
            <button
              type="submit"
              form="commission-editor-form"
              disabled={isSaving}
              className={submitButtonClass(
                modalMode === "edit"
                  ? "bg-yellow-500 hover:bg-yellow-600"
                  : "bg-blue-600 hover:bg-blue-700"
              )}
            >
              {isSaving
                ? "Saving…"
                : modalMode === "edit"
                  ? "Save Changes"
                  : "Add Commission"}
            </button>
          </div>
        }
      >
        {(formError || mutationError) && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {formError || mutationError}
          </div>
        )}

        <form
          id="commission-editor-form"
          onSubmit={handleSave}
          className="space-y-4"
        >
          <div>
            <label className={labelClass} htmlFor="comm-name">
              Commission Name
            </label>
            <input
              id="comm-name"
              type="text"
              autoFocus
              required
              maxLength={100}
              placeholder="e.g. Fold, Pressing, Delivery"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className={inputClass}
            />
          </div>

          {!(modalMode === "edit" && editing?.calc_mode === "fixed_amount") && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass} htmlFor="comm-unit-label">
                  Unit Label
                </label>
                <input
                  id="comm-unit-label"
                  type="text"
                  required
                  maxLength={40}
                  placeholder="e.g. fold, pc, trip, load"
                  value={form.unit_label}
                  onChange={(e) =>
                    setForm({ ...form, unit_label: e.target.value })
                  }
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="comm-default-rate">
                  Default Rate (₱/unit)
                </label>
                <input
                  id="comm-default-rate"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={form.default_rate}
                  onChange={(e) =>
                    setForm({ ...form, default_rate: e.target.value })
                  }
                  className={inputClass}
                />
              </div>
            </div>
          )}

          <div>
            <label className={labelClass} htmlFor="comm-split-mode">
              Split Mode
            </label>
            <select
              id="comm-split-mode"
              value={form.split_mode}
              onChange={(e) => setForm({ ...form, split_mode: e.target.value })}
              className={inputClass}
            >
              {Object.entries(SPLIT_MODE_META).map(([value, meta]) => (
                <option key={value} value={value}>
                  {meta.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {SPLIT_MODE_META[form.split_mode]?.description}
            </p>
          </div>

          <label className="flex items-center gap-3 min-h-11 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-sm font-medium text-gray-800 dark:text-gray-200">
              Active (triggerable in Services, Attendance &amp; Payroll)
            </span>
          </label>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Commission Type"
        message={`Delete “${deleteTarget?.name}”? Historical payslips will keep their snapshot.`}
        confirmLabel="Delete"
        accent="red"
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export default CommissionsPanel;
