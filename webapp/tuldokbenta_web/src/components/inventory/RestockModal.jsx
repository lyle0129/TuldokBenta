// components/inventory/RestockModal.jsx
import { useEffect, useState } from "react";
import Modal from "../shared/Modal";
import {
  labelClass,
  inputClass,
  alertClass,
  cancelButtonClass,
  submitButtonClass,
} from "../shared/fieldStyles";

/** Common pack sizes for quick one-tap selection. */
const PACK_SIZE_PRESETS = [6, 7, 12, 14];

/** Tap-sized shortcuts for adding individual units. */
const QUICK_UNIT_AMOUNTS = [1, 6, 12, 24];

/**
 * "A delivery arrived" — adds to the stock already on the item.
 *
 * Deliberately additive with no way to type an absolute number. The absolute
 * value lives in EditItemModal, because writing one overwrites whatever sales
 * have deducted since the form was opened; this modal's computed amount is
 * sent to POST /inventory/:id/restock, which increments in SQL instead.
 */
const RestockModal = ({
  item,
  onClose,
  onConfirm,
  isSubmitting = false,
  errorMessage = null,
}) => {
  const [mode, setMode] = useState("packs");
  const [packs, setPacks] = useState("");
  const [perPack, setPerPack] = useState("6");
  const [amount, setAmount] = useState("");

  // Declared before the null guard: hooks must run in the same order on every
  // render. Reopening on a different item must not inherit the last entry.
  useEffect(() => {
    setMode("packs");
    setPacks("");
    setPerPack("6");
    setAmount("");
  }, [item?.id]);

  if (!item) return null;

  const parsedPacks = Number(packs);
  const parsedPerPack = Number(perPack);
  const parsedAmount = Number(amount);

  const isValid =
    mode === "packs"
      ? packs !== "" &&
        perPack !== "" &&
        Number.isInteger(parsedPacks) &&
        parsedPacks >= 1 &&
        Number.isInteger(parsedPerPack) &&
        parsedPerPack >= 1
      : amount !== "" && Number.isInteger(parsedAmount) && parsedAmount >= 1;

  const totalToAdd = isValid
    ? mode === "packs"
      ? parsedPacks * parsedPerPack
      : parsedAmount
    : 0;
  const current = Number(item.stock) || 0;

  const submit = () => {
    if (!isValid || isSubmitting) return;
    onConfirm(item.id, totalToAdd);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Add Stock"
      accent="green"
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
            className={submitButtonClass("bg-green-600 hover:bg-green-700")}
          >
            {isSubmitting ? "Adding…" : "Add to Stock"}
          </button>
        </div>
      }
    >
      {errorMessage && (
        <div role="alert" className={`${alertClass} mb-4`}>
          {errorMessage}
        </div>
      )}

      <p className="font-semibold text-gray-800 dark:text-gray-100">
        {item.item_name}
      </p>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
        Currently {current} in stock
      </p>

      <div
        role="tablist"
        aria-label="Restock entry mode"
        className="grid grid-cols-2 gap-1 p-1 mb-4 rounded-lg bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "packs"}
          onClick={() => setMode("packs")}
          className={`min-h-10 rounded-md text-sm font-medium transition ${
            mode === "packs"
              ? "bg-white dark:bg-gray-900 text-green-700 dark:text-green-400 shadow-sm"
              : "text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white"
          }`}
        >
          By Packs
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "units"}
          onClick={() => setMode("units")}
          className={`min-h-10 rounded-md text-sm font-medium transition ${
            mode === "units"
              ? "bg-white dark:bg-gray-900 text-green-700 dark:text-green-400 shadow-sm"
              : "text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white"
          }`}
        >
          By Units
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {mode === "packs" ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass} htmlFor="restock-packs">
                  Number of packs
                </label>
                <input
                  id="restock-packs"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  autoFocus
                  value={packs}
                  onChange={(e) => setPacks(e.target.value)}
                  placeholder="1"
                  className={`${inputClass} focus:ring-green-500`}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="restock-per-pack">
                  Items per pack
                </label>
                <input
                  id="restock-per-pack"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  value={perPack}
                  onChange={(e) => setPerPack(e.target.value)}
                  placeholder="6"
                  className={`${inputClass} focus:ring-green-500`}
                />
              </div>
            </div>

            <div className="flex items-center gap-2 mt-3">
              <span className="text-xs font-medium text-gray-500 dark:text-gray-400 shrink-0">
                Pack size:
              </span>
              {PACK_SIZE_PRESETS.map((size) => {
                const isActive = perPack === String(size);
                return (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setPerPack(String(size))}
                    aria-pressed={isActive}
                    className={`flex-1 min-h-9 rounded-md border text-sm font-medium active:scale-95 transition ${
                      isActive
                        ? "bg-green-50 dark:bg-green-950/60 border-green-500 text-green-700 dark:text-green-300"
                        : "bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700"
                    }`}
                  >
                    {size}
                  </button>
                );
              })}
            </div>

            {isValid && (
              <p className="mt-4 text-center text-sm font-medium text-green-700 dark:text-green-400">
                {parsedPacks} × {parsedPerPack} = +{totalToAdd} units
              </p>
            )}
          </>
        ) : (
          <>
            <label className={labelClass} htmlFor="restock-amount">
              Quantity to add
            </label>
            <input
              id="restock-amount"
              type="number"
              inputMode="numeric"
              min="1"
              step="1"
              autoFocus
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
              className={`${inputClass} focus:ring-green-500`}
            />

            <div className="flex gap-2 mt-3">
              {QUICK_UNIT_AMOUNTS.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setAmount(String((Number(amount) || 0) + n))}
                  className="flex-1 min-h-11 rounded-md bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm font-medium hover:bg-gray-200 dark:hover:bg-gray-700 active:scale-95 transition"
                >
                  +{n}
                </button>
              ))}
            </div>
          </>
        )}

        {/* Shows the arithmetic so nobody mistakes this for the absolute field. */}
        <p className="mt-4 text-center text-sm text-gray-600 dark:text-gray-400">
          {current}
          <span className="mx-2 text-gray-400 dark:text-gray-500">→</span>
          <span className="text-lg font-bold text-green-700 dark:text-green-400">
            {isValid ? current + totalToAdd : current}
          </span>
          <span className="ml-1">in stock</span>
        </p>
      </form>
    </Modal>
  );
};

export default RestockModal;
