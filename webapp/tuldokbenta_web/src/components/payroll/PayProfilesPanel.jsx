// components/payroll/PayProfilesPanel.jsx
import { useState } from "react";
import { Pencil } from "lucide-react";
import { usePayProfiles } from "../../hooks/usePayProfiles";
import { formatCurrency } from "../../utils/format";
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

const validateForm = (form) => {
  const fields = [
    ["daily_rate", "Daily rate"],
    ["ot_hourly_rate", "OT hourly rate"],
    ["fold_rate", "Fold rate"],
    ["standard_shift_hours", "Standard shift hours"],
    ["half_day_threshold_hours", "Half-day threshold hours"],
  ];

  const parsed = {};
  for (const [key, label] of fields) {
    const raw = form[key];
    if (raw === "" || raw === null || raw === undefined) {
      return { ok: false, message: `${label} is required.` };
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      return { ok: false, message: `${label} must be a valid number.` };
    }
    parsed[key] = Math.round(n * 100) / 100;
  }

  if (parsed.daily_rate < 0 || parsed.ot_hourly_rate < 0 || parsed.fold_rate < 0) {
    return { ok: false, message: "Rates must be 0 or greater." };
  }
  if (parsed.standard_shift_hours <= 0 || parsed.standard_shift_hours > 24) {
    return {
      ok: false,
      message: "Standard shift hours must be greater than 0 and at most 24.",
    };
  }
  if (
    parsed.half_day_threshold_hours < 0 ||
    parsed.half_day_threshold_hours > parsed.standard_shift_hours
  ) {
    return {
      ok: false,
      message:
        "Half-day threshold hours must be between 0 and standard shift hours.",
    };
  }

  return { ok: true, value: parsed };
};

const PayProfilesPanel = () => {
  const {
    profiles,
    isLoading,
    error,
    mutationError,
    isSaving,
    resetError,
    saveProfile,
  } = usePayProfiles();

  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(null);
  const [statusMessage, setStatusMessage] = useState(null);

  const openEditor = (worker) => {
    resetError();
    setStatusMessage(null);
    setEditing(worker);
    setForm({
      daily_rate: String(worker.daily_rate ?? 0),
      ot_hourly_rate: String(worker.ot_hourly_rate ?? 0),
      fold_rate: String(worker.fold_rate ?? 0),
      standard_shift_hours: String(worker.standard_shift_hours ?? 8),
      half_day_threshold_hours: String(worker.half_day_threshold_hours ?? 4),
    });
  };

  const closeEditor = () => {
    setEditing(null);
    setForm(null);
    resetError();
  };

  const validation = form ? validateForm(form) : { ok: false, message: null };

  const handleSave = async () => {
    if (!editing || !validation.ok || isSaving) return;
    const res = await saveProfile(editing.user_id, validation.value);
    if (res.ok) {
      const label = editing.full_name || editing.username;
      setStatusMessage(`Saved pay profile for ${label}.`);
      setEditing(null);
      setForm(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-5">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Configure daily wages, overtime hourly rates, per-fold commissions, and
          shift hour thresholds for each worker in this shop.
        </p>
      </div>

      {statusMessage && (
        <div
          role="status"
          className="rounded-md border border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950 px-4 py-2 text-sm text-green-800 dark:text-green-200"
        >
          {statusMessage}
        </div>
      )}

      {error && (
        <div role="alert" className={alertClass}>
          {error}
        </div>
      )}

      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6">
        {isLoading ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading worker pay profiles…
          </p>
        ) : profiles.length === 0 ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 italic">
            No active workers in your scope for this shop.
          </p>
        ) : (
          <div className="space-y-4">
            {profiles.map((worker) => {
              const displayName = worker.full_name || worker.username;
              return (
                <div key={worker.user_id} className={rowCardClass}>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-lg text-gray-900 dark:text-gray-100">
                        {displayName}
                      </h3>
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        @{worker.username}
                      </span>
                      {!worker.has_profile && (
                        <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300">
                          Default rates
                        </span>
                      )}
                    </div>

                    <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-3 text-sm">
                      <div>
                        <dt className="text-xs text-gray-500 dark:text-gray-400">
                          Daily Rate
                        </dt>
                        <dd className="font-semibold text-gray-900 dark:text-gray-100">
                          {formatCurrency(worker.daily_rate)}
                          <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
                            {" "}
                            /day
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-gray-500 dark:text-gray-400">
                          OT Hourly Rate
                        </dt>
                        <dd className="font-semibold text-gray-900 dark:text-gray-100">
                          {formatCurrency(worker.ot_hourly_rate)}
                          <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
                            {" "}
                            /hr
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-gray-500 dark:text-gray-400">
                          Fold Rate
                        </dt>
                        <dd className="font-semibold text-gray-900 dark:text-gray-100">
                          {formatCurrency(worker.fold_rate)}
                          <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
                            {" "}
                            /fold
                          </span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-gray-500 dark:text-gray-400">
                          Standard Shift
                        </dt>
                        <dd className="font-semibold text-gray-900 dark:text-gray-100">
                          {worker.standard_shift_hours} hrs
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-gray-500 dark:text-gray-400">
                          Half-Day Threshold
                        </dt>
                        <dd className="font-semibold text-gray-900 dark:text-gray-100">
                          {worker.half_day_threshold_hours} hrs
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className={rowActionsClass}>
                    <button
                      type="button"
                      onClick={() => openEditor(worker)}
                      aria-label={`Edit rates for ${displayName}`}
                      className={rowActionClass(rowActionAccents.yellow)}
                    >
                      <Pencil size={16} className="flex-shrink-0" aria-hidden="true" />
                      Edit Rates
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Modal
        open={Boolean(editing && form)}
        onClose={closeEditor}
        title={
          editing
            ? `Edit Pay Profile · ${editing.full_name || editing.username}`
            : "Edit Pay Profile"
        }
        accent="yellow"
        size="md"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
            <button type="button" onClick={closeEditor} className={cancelButtonClass}>
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!validation.ok || isSaving}
              className={submitButtonClass("bg-yellow-500 hover:bg-yellow-600")}
            >
              {isSaving ? "Saving…" : "Save Profile"}
            </button>
          </div>
        }
      >
        {mutationError && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {mutationError}
          </div>
        )}

        {form && !validation.ok && validation.message && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {validation.message}
          </div>
        )}

        {form && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              handleSave();
            }}
          >
            <div>
              <label className={labelClass} htmlFor="pay-daily-rate">
                Daily Rate (₱/day)
              </label>
              <input
                id="pay-daily-rate"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={form.daily_rate}
                onChange={(e) => setForm({ ...form, daily_rate: e.target.value })}
                className={`${inputClass} focus:ring-yellow-500`}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="pay-ot-rate">
                OT Hourly Rate (₱/hr)
              </label>
              <input
                id="pay-ot-rate"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={form.ot_hourly_rate}
                onChange={(e) =>
                  setForm({ ...form, ot_hourly_rate: e.target.value })
                }
                className={`${inputClass} focus:ring-yellow-500`}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="pay-fold-rate">
                Fold Rate (₱/fold)
              </label>
              <input
                id="pay-fold-rate"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={form.fold_rate}
                onChange={(e) => setForm({ ...form, fold_rate: e.target.value })}
                className={`${inputClass} focus:ring-yellow-500`}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass} htmlFor="pay-shift-hours">
                  Standard Shift Hours
                </label>
                <input
                  id="pay-shift-hours"
                  type="number"
                  inputMode="decimal"
                  min="0.25"
                  max="24"
                  step="0.25"
                  value={form.standard_shift_hours}
                  onChange={(e) =>
                    setForm({ ...form, standard_shift_hours: e.target.value })
                  }
                  className={`${inputClass} focus:ring-yellow-500`}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="pay-half-day-hours">
                  Half-Day Threshold (hrs)
                </label>
                <input
                  id="pay-half-day-hours"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max="24"
                  step="0.25"
                  value={form.half_day_threshold_hours}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      half_day_threshold_hours: e.target.value,
                    })
                  }
                  className={`${inputClass} focus:ring-yellow-500`}
                />
              </div>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};

export default PayProfilesPanel;
