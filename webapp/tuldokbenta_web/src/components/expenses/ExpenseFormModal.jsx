// components/expenses/ExpenseFormModal.jsx
import { useEffect, useMemo, useState } from "react";
import Modal from "../shared/Modal";
import {
  alertClass,
  cancelButtonClass,
  inputClass,
  labelClass,
  noticeClass,
  submitButtonClass,
} from "../shared/fieldStyles";

const toLocalIsoDate = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const normalizeDateInput = (value) => {
  if (!value) return toLocalIsoDate();
  return String(value).slice(0, 10);
};

/**
 * Add or Edit Expense dialog.
 *
 * Enforces positive amounts for regular expenses unless "Adjustment / Reversal"
 * is checked, in which case non-zero positive or negative reversal amounts are
 * permitted for balancing and error-correction entries.
 */
const ExpenseFormModal = ({
  open,
  expense = null,
  categories = [],
  onClose,
  onSubmit,
  isSubmitting = false,
  errorMessage = null,
}) => {
  const isEdit = Boolean(expense);

  const activeCategories = useMemo(
    () => categories.filter((cat) => cat.is_active),
    [categories]
  );

  // When editing an expense whose category was later deactivated, keep it
  // selectable so unrelated edits do not silently clear the category.
  const selectableCategories = useMemo(() => {
    if (!expense?.category_id) return activeCategories;
    const existsInActive = activeCategories.some(
      (cat) => Number(cat.id) === Number(expense.category_id)
    );
    if (existsInActive) return activeCategories;
    const current = categories.find(
      (cat) => Number(cat.id) === Number(expense.category_id)
    );
    if (current) return [current, ...activeCategories];
    if (expense.category_name) {
      return [
        {
          id: expense.category_id,
          name: expense.category_name,
          is_active: false,
        },
        ...activeCategories,
      ];
    }
    return activeCategories;
  }, [activeCategories, categories, expense]);

  const [expenseDate, setExpenseDate] = useState(() => toLocalIsoDate());
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [isAdjustment, setIsAdjustment] = useState(false);
  const [notes, setNotes] = useState("");
  const [categoryTouched, setCategoryTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCategoryTouched(false);
    if (expense) {
      setExpenseDate(normalizeDateInput(expense.expense_date));
      setCategoryId(
        expense.category_id !== null && expense.category_id !== undefined
          ? String(expense.category_id)
          : ""
      );
      setAmount(
        expense.amount !== undefined && expense.amount !== null
          ? String(expense.amount)
          : ""
      );
      setIsAdjustment(Boolean(expense.is_adjustment));
      setNotes(expense.notes ?? "");
    } else {
      setExpenseDate(toLocalIsoDate());
      setCategoryId(
        activeCategories[0]?.id !== undefined
          ? String(activeCategories[0].id)
          : ""
      );
      setAmount("");
      setIsAdjustment(false);
      setNotes("");
    }
    // Only reset on open/target change so background query refreshes do not
    // discard unsaved user input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, expense]);

  useEffect(() => {
    if (
      open &&
      !expense &&
      !categoryTouched &&
      !categoryId &&
      activeCategories.length > 0
    ) {
      setCategoryId(String(activeCategories[0].id));
    }
  }, [open, expense, categoryTouched, categoryId, activeCategories]);

  const parsedAmount = Number(amount);
  const hasAmountInput = String(amount).trim() !== "";
  const isNumericAmount = hasAmountInput && Number.isFinite(parsedAmount);
  const amountRuleSatisfied = isAdjustment
    ? isNumericAmount && parsedAmount !== 0
    : isNumericAmount && parsedAmount > 0;

  let amountValidationError = null;
  if (hasAmountInput && !isNumericAmount) {
    amountValidationError = "Enter a valid numeric amount.";
  } else if (hasAmountInput && !isAdjustment && parsedAmount <= 0) {
    amountValidationError =
      "Regular expenses must be greater than ₱0.00. Check Adjustment / Reversal to enter a negative reversal.";
  } else if (hasAmountInput && isAdjustment && parsedAmount === 0) {
    amountValidationError = "Adjustment amount cannot be 0.";
  }

  const isValid =
    Boolean(expenseDate) && Boolean(categoryId) && amountRuleSatisfied;

  const submit = () => {
    if (!isValid || isSubmitting) return;
    onSubmit({
      expense_date: expenseDate,
      category_id: Number(categoryId),
      amount: Number(parsedAmount.toFixed(2)),
      is_adjustment: Boolean(isAdjustment),
      notes: notes.trim() || null,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEdit ? "Edit Expense" : "Add Expense"}
      accent={isEdit ? "yellow" : "blue"}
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
            onClick={submit}
            disabled={!isValid || isSubmitting}
            className={submitButtonClass(
              isEdit
                ? "bg-yellow-600 hover:bg-yellow-700"
                : "bg-blue-600 hover:bg-blue-700"
            )}
          >
            {isSubmitting
              ? "Saving…"
              : isEdit
                ? "Save Changes"
                : "Add Expense"}
          </button>
        </div>
      }
    >
      {errorMessage && (
        <div role="alert" className={`${alertClass} mb-4`}>
          {errorMessage}
        </div>
      )}

      {selectableCategories.length === 0 && (
        <div className={`${noticeClass} mb-4`}>
          No active expense categories yet. Add or activate a category (or pick a
          starter template) before recording an expense.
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
          <label className={labelClass} htmlFor="expense-date">
            Date of Expense
          </label>
          <input
            id="expense-date"
            type="date"
            required
            value={expenseDate}
            onChange={(e) => setExpenseDate(e.target.value)}
            className={inputClass}
          />
        </div>

        <div>
          <label className={labelClass} htmlFor="expense-category">
            Category
          </label>
          <select
            id="expense-category"
            required
            value={categoryId}
            onChange={(e) => {
              setCategoryTouched(true);
              setCategoryId(e.target.value);
            }}
            className={inputClass}
          >
            <option value="">Select a category…</option>
            {selectableCategories.map((cat) => (
              <option key={cat.id} value={String(cat.id)}>
                {cat.name}
                {cat.is_active ? "" : " (Inactive)"}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className={labelClass} htmlFor="expense-amount">
            Amount (₱)
          </label>
          <input
            id="expense-amount"
            type="number"
            step="0.01"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={isAdjustment ? "e.g. -500.00" : "e.g. 1250.00"}
            className={inputClass}
          />
          {amountValidationError && (
            <p className="text-xs text-red-600 dark:text-red-400 mt-1">
              {amountValidationError}
            </p>
          )}
        </div>

        <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 p-3">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              id="expense-is-adjustment"
              type="checkbox"
              checked={isAdjustment}
              onChange={(e) => setIsAdjustment(e.target.checked)}
              className="mt-0.5 w-5 h-5 rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-sm text-gray-800 dark:text-gray-200">
              <span className="font-medium block">Adjustment / Reversal</span>
              <span className="text-xs text-gray-500 dark:text-gray-400 block mt-0.5">
                {isAdjustment
                  ? "Allows negative reversal amounts (e.g. -450.00 for wrong encoding or balancing) — any non-zero amount is accepted."
                  : "Check this to record a negative reversal or balancing adjustment."}
              </span>
            </span>
          </label>
        </div>

        <div>
          <label className={labelClass} htmlFor="expense-notes">
            Notes
          </label>
          <textarea
            id="expense-notes"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional description, receipt reference, or reversal reason…"
            className={inputClass}
          />
        </div>
      </form>
    </Modal>
  );
};

export default ExpenseFormModal;
