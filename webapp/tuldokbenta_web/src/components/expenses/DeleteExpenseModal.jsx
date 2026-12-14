// components/expenses/DeleteExpenseModal.jsx
import { useEffect, useState } from "react";
import Modal from "../shared/Modal";
import {
  alertClass,
  cancelButtonClass,
  inputClass,
  labelClass,
  noticeClass,
  submitButtonClass,
} from "../shared/fieldStyles";

/**
 * Soft-delete confirmation dialog with optional Reason input.
 * Used for both expense entries and expense categories so deletions appear
 * cleanly in Recently Deleted with context.
 */
const DeleteExpenseModal = ({
  open,
  title = "Delete Expense",
  itemLabel = "",
  description = "",
  warning = null,
  confirmLabel = "Delete",
  isSubmitting = false,
  errorMessage = null,
  onConfirm,
  onClose,
}) => {
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (open) {
      setReason("");
    }
  }, [open]);

  const handleConfirm = (e) => {
    if (e) e.preventDefault();
    if (isSubmitting) return;
    onConfirm(reason.trim());
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      accent="red"
      size="md"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className={cancelButtonClass}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isSubmitting}
            className={submitButtonClass("bg-red-600 hover:bg-red-700")}
          >
            {isSubmitting ? "Deleting…" : confirmLabel}
          </button>
        </div>
      }
    >
      {errorMessage && (
        <div role="alert" className={`${alertClass} mb-4`}>
          {errorMessage}
        </div>
      )}

      <form onSubmit={handleConfirm} className="space-y-4">
        {itemLabel && (
          <p className="font-semibold text-gray-900 dark:text-gray-100">
            {itemLabel}
          </p>
        )}

        {description && (
          <p className="text-sm text-gray-700 dark:text-gray-300">
            {description}
          </p>
        )}

        {warning && <div className={noticeClass}>{warning}</div>}

        <div>
          <label className={labelClass} htmlFor="delete-expense-reason">
            Reason (optional)
          </label>
          <input
            id="delete-expense-reason"
            type="text"
            maxLength={255}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Duplicate entry, wrong amount"
            className={inputClass}
          />
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            Soft-deleted items can be reviewed and restored from Recently Deleted.
          </p>
        </div>
      </form>
    </Modal>
  );
};

export default DeleteExpenseModal;
