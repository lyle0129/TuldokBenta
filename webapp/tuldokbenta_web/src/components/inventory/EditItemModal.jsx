// components/inventory/EditItemModal.jsx
import { useEffect, useState } from "react";
import Modal from "../shared/Modal";
import {
  labelClass,
  inputClass,
  alertClass,
  noticeClass,
  cancelButtonClass,
  submitButtonClass,
} from "../shared/fieldStyles";

/**
 * Correcting an item's details.
 *
 * The stock field here is an absolute set, not an addition, which is why it
 * sits below a divider and says so: typing a number that was read a minute ago
 * overwrites any deduction a sale made in between. Routine restocking belongs
 * in RestockModal.
 *
 * Only changed fields are sent — the page used to spread the whole row into the
 * PUT body, so opening and saving with no edits still rewrote every column.
 */
const EditItemModal = ({
  item,
  onClose,
  onSubmit,
  classifications = [],
  isSubmitting = false,
  errorMessage = null,
}) => {
  const [form, setForm] = useState(null);

  useEffect(() => {
    setForm(
      item
        ? {
            item_name: item.item_name ?? "",
            item_classification: item.item_classification ?? "",
            price: String(item.price ?? ""),
            stock: String(item.stock ?? ""),
            commission_enabled: Boolean(item.commission_enabled),
            commission_amount:
              item.commission_amount !== undefined &&
              item.commission_amount !== null &&
              Number(item.commission_amount) > 0
                ? String(item.commission_amount)
                : "",
            low_stock_notify: item.low_stock_notify !== false,
            low_stock_threshold:
              item.low_stock_threshold !== null &&
              item.low_stock_threshold !== undefined
                ? String(item.low_stock_threshold)
                : "",
          }
        : null
    );
  }, [item]);

  if (!item || !form) return null;

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const name = form.item_name.trim();
  const price = Number(form.price);
  const stock = Number(form.stock);
  const commissionAmount = Number(form.commission_amount);
  const commissionValid =
    !form.commission_enabled ||
    (form.commission_amount !== "" &&
      Number.isFinite(commissionAmount) &&
      commissionAmount > 0 &&
      commissionAmount <= 99999999.99);

  const thresholdNum = Number(form.low_stock_threshold);
  const lowStockThresholdValid =
    !form.low_stock_notify ||
    form.low_stock_threshold === "" ||
    (Number.isInteger(thresholdNum) &&
      thresholdNum >= 0 &&
      thresholdNum <= 100000);

  const isValid =
    name !== "" &&
    form.price !== "" &&
    Number.isFinite(price) &&
    price >= 0 &&
    form.stock !== "" &&
    Number.isInteger(stock) &&
    stock >= 0 &&
    commissionValid &&
    lowStockThresholdValid;

  const renamed = name !== item.item_name;
  const stockChanged = stock !== Number(item.stock);

  const submit = () => {
    if (!isValid || isSubmitting) return;

    const updates = {};
    if (renamed) updates.item_name = name;
    if (form.item_classification.trim() !== (item.item_classification ?? "")) {
      updates.item_classification = form.item_classification.trim();
    }
    if (price !== Number(item.price)) updates.price = price;
    if (stockChanged) updates.stock = stock;

    const origEnabled = Boolean(item.commission_enabled);
    const origAmount = Number(item.commission_amount ?? 0);
    const nextEnabled = Boolean(form.commission_enabled);
    const nextAmount = nextEnabled
      ? Math.round(commissionAmount * 100) / 100
      : 0;
    if (nextEnabled !== origEnabled) updates.commission_enabled = nextEnabled;
    if (nextAmount !== origAmount) updates.commission_amount = nextAmount;

    const origNotify = item.low_stock_notify !== false;
    const nextNotify = Boolean(form.low_stock_notify);
    if (nextNotify !== origNotify) updates.low_stock_notify = nextNotify;

    const origThreshold =
      item.low_stock_threshold !== null &&
      item.low_stock_threshold !== undefined
        ? Number(item.low_stock_threshold)
        : null;
    const nextThreshold =
      form.low_stock_threshold === "" ? null : thresholdNum;
    if (nextThreshold !== origThreshold) {
      updates.low_stock_threshold = nextThreshold;
    }

    onSubmit(item.id, updates);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit Item"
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
            className={submitButtonClass("bg-yellow-500 hover:bg-yellow-600")}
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
          <label className={labelClass} htmlFor="edit-item-name">
            Item Name
          </label>
          <input
            id="edit-item-name"
            type="text"
            value={form.item_name}
            onChange={set("item_name")}
            className={`${inputClass} focus:ring-yellow-500`}
          />
          {renamed && (
            <p className={`${noticeClass} mt-2`}>
              Renaming breaks the link to this item on any unpaid open sale —
              those lines will not restock if the sale is edited or deleted.
            </p>
          )}
        </div>

        <div>
          <label className={labelClass} htmlFor="edit-item-classification">
            Classification
          </label>
          <input
            id="edit-item-classification"
            type="text"
            list="edit-item-classifications"
            value={form.item_classification}
            onChange={set("item_classification")}
            placeholder="Type or select"
            className={`${inputClass} focus:ring-yellow-500`}
          />
          <datalist id="edit-item-classifications">
            {classifications.map((cls) => (
              <option key={cls} value={cls} />
            ))}
          </datalist>
        </div>

        <div>
          <label className={labelClass} htmlFor="edit-item-price">
            Price (₱)
          </label>
          <input
            id="edit-item-price"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={form.price}
            onChange={set("price")}
            className={`${inputClass} focus:ring-yellow-500`}
          />
        </div>

        <div className="pt-3 border-t border-gray-200 dark:border-gray-700 space-y-3">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(form.commission_enabled)}
              onChange={(e) =>
                setForm({
                  ...form,
                  commission_enabled: e.target.checked,
                })
              }
              className="h-4 w-4 rounded border-gray-300 text-yellow-500 focus:ring-yellow-500"
            />
            <span className="text-sm font-medium text-gray-800 dark:text-gray-100">
              Earn commission when sold
            </span>
          </label>
          {form.commission_enabled && (
            <div>
              <label className={labelClass} htmlFor="edit-item-commission-amount">
                Commission per item (₱)
              </label>
              <input
                id="edit-item-commission-amount"
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={form.commission_amount}
                onChange={set("commission_amount")}
                placeholder="0.00"
                className={`${inputClass} focus:ring-yellow-500`}
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                Paid sales add this amount per unit to the daily on-duty Item Sales
                pool. Freebies priced at ₱0 never earn commission.
              </p>
            </div>
          )}
        </div>

        <div className="pt-3 border-t border-gray-200 dark:border-gray-700 space-y-3">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(form.low_stock_notify)}
              onChange={(e) =>
                setForm({
                  ...form,
                  low_stock_notify: e.target.checked,
                })
              }
              className="h-4 w-4 rounded border-gray-300 text-yellow-500 focus:ring-yellow-500"
            />
            <span className="text-sm font-medium text-gray-800 dark:text-gray-100">
              Notify when stock is low
            </span>
          </label>
          {form.low_stock_notify && (
            <div>
              <label className={labelClass} htmlFor="edit-item-low-stock-threshold">
                Custom Low-Stock Threshold (optional)
              </label>
              <input
                id="edit-item-low-stock-threshold"
                type="number"
                inputMode="numeric"
                min="0"
                max="100000"
                step="1"
                value={form.low_stock_threshold}
                onChange={set("low_stock_threshold")}
                placeholder="Use shop default"
                className={`${inputClass} focus:ring-yellow-500`}
              />
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
          <label className={labelClass} htmlFor="edit-item-stock">
            Correct Stock Count
          </label>
          <input
            id="edit-item-stock"
            type="number"
            inputMode="numeric"
            min="0"
            step="1"
            value={form.stock}
            onChange={set("stock")}
            className={`${inputClass} focus:ring-yellow-500`}
          />
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            Replaces the count outright — for a physical recount, not a delivery.
            Use <strong>Add Stock</strong> to add to what is already there.
          </p>
          {stockChanged && (
            <p className={`${noticeClass} mt-2`}>
              Overwrites {item.stock} with {form.stock}. Any sale made since this
              page loaded will not be reflected.
            </p>
          )}
        </div>
      </form>
    </Modal>
  );
};

export default EditItemModal;
