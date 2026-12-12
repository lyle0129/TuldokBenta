import React, { useState, useEffect } from "react";
import Modal from "../shared/Modal";
import { formatCurrency, saleTotal } from "../../utils/format";
import {
  alertClass,
  cancelButtonClass,
  inputClass,
  labelClass,
  noticeClass,
  submitButtonClass,
} from "../shared/fieldStyles";

/**
 * Manager+ modal to soft-delete a closed (paid) sale.
 *
 * Offers an optional reason and an explicit opt-in restock checkbox (unchecked
 * by default) because a closed sale may represent either a cancelled order that
 * never left the shelf or a mistaken entry whose physical stock was already used.
 */
const DeleteClosedSaleModal = ({ sale, onClose, onConfirm }) => {
  const [reason, setReason] = useState("");
  const [restock, setRestock] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setReason("");
    setRestock(false);
    setIsDeleting(false);
    setError(null);
  }, [sale]);

  if (!sale) return null;

  const itemCount = (sale.items || []).reduce(
    (sum, it) => sum + Number(it.qty || 1),
    0
  );

  const handleConfirm = async () => {
    setIsDeleting(true);
    setError(null);
    const result = await onConfirm({
      restock,
      reason: reason.trim() || undefined,
    });
    setIsDeleting(false);
    if (result && result.ok === false) {
      setError(result.message || "Could not delete closed sale.");
      return;
    }
    onClose?.();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Delete Invoice #${sale.invoice_number}`}
      accent="red"
      size="md"
      footer={
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className={`flex-1 ${cancelButtonClass}`}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isDeleting}
            className={`flex-1 ${submitButtonClass(
              "bg-red-600 hover:bg-red-700"
            )}`}
          >
            {isDeleting ? "Deleting…" : "Delete Sale"}
          </button>
        </div>
      }
    >
      {error && (
        <div role="alert" className={`mb-4 ${alertClass}`}>
          {error}
        </div>
      )}

      <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/70 p-3.5 mb-4 text-sm space-y-1">
        <p className="font-semibold text-gray-900 dark:text-gray-100">
          Invoice #{sale.invoice_number} · {formatCurrency(saleTotal(sale))}
        </p>
        {sale.customer_name && (
          <p className="text-gray-600 dark:text-gray-300">
            Customer: {sale.customer_name}
          </p>
        )}
        <p className="text-gray-500 dark:text-gray-400">
          {itemCount} {itemCount === 1 ? "unit" : "units"} across{" "}
          {(sale.items || []).length}{" "}
          {(sale.items || []).length === 1 ? "line" : "lines"}
        </p>
      </div>

      <div className={`mb-4 ${noticeClass}`}>
        {restock ? (
          <>
            This closed sale will be moved to <strong>Recently Deleted</strong>,
            excluded from sales reports, and{" "}
            <strong>item quantities will be returned to inventory stock</strong>.
            Restoring it later will re-deduct those quantities.
          </>
        ) : (
          <>
            This closed sale will be moved to <strong>Recently Deleted</strong>{" "}
            and excluded from sales reports.{" "}
            <strong>Inventory stock will not be changed.</strong> You can
            restore it later from Recently Deleted.
          </>
        )}
      </div>

      <label className="flex items-start gap-3 p-3 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 cursor-pointer mb-4">
        <input
          type="checkbox"
          checked={restock}
          onChange={(e) => setRestock(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-500"
        />
        <span className="text-sm font-medium text-gray-800 dark:text-gray-200">
          Return items to inventory stock
        </span>
      </label>

      <div>
        <label htmlFor="delete-closed-sale-reason" className={labelClass}>
          Reason (optional)
        </label>
        <input
          id="delete-closed-sale-reason"
          type="text"
          maxLength={255}
          placeholder="e.g. Duplicate entry, wrong customer…"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className={inputClass}
        />
      </div>
    </Modal>
  );
};

export default DeleteClosedSaleModal;
