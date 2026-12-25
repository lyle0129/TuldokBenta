// components/payroll/PayProfilesPanel.jsx
import { useState } from "react";
import { Pencil } from "lucide-react";
import { useFeedback } from "../../context/FeedbackContext";
import { useCommissions } from "../../hooks/useCommissions";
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
  const [commRatesForm, setCommRatesForm] = useState({});
  const { activeCommissions } = useCommissions();
  const hasCommissions = activeCommissions.length > 0;
  const { showSuccess } = useFeedback();

  const resolveWorkerCommRate = (worker, ct) => {
    const existing = Array.isArray(worker?.commission_rates)
      ? worker.commission_rates.find(
          (r) =>
            Number(r.commission_type_id) === Number(ct.id) ||
            (r.code && r.code === ct.code)
        )
      : null;
    const isEnabled =
      existing === null || existing === undefined || existing.is_enabled === undefined
        ? true
        : Boolean(existing.is_enabled);
    const hasCustom =
      existing !== null &&
      existing !== undefined &&
      existing.rate !== null &&
      existing.rate !== undefined;
    const effectiveRate = hasCustom
      ? Number(existing.rate)
      : ct.code === "fold" &&
          Number(ct.default_rate) === 0 &&
          Number(worker?.fold_rate) > 0
        ? Number(worker.fold_rate)
        : Number(ct.default_rate ?? 0);
    return {
      isEnabled,
      hasCustom,
      customRate: hasCustom ? String(existing.rate) : "",
      effectiveRate,
    };
  };

  const openEditor = (worker) => {
    resetError();
    setEditing(worker);
    setForm({
      daily_rate: String(worker.daily_rate ?? 0),
      ot_hourly_rate: String(worker.ot_hourly_rate ?? 0),
      fold_rate: String(worker.fold_rate ?? 0),
      standard_shift_hours: String(worker.standard_shift_hours ?? 8),
      half_day_threshold_hours: String(worker.half_day_threshold_hours ?? 4),
    });
    const nextComm = {};
    for (const ct of activeCommissions) {
      const r = resolveWorkerCommRate(worker, ct);
      nextComm[ct.id] = {
        is_enabled: r.isEnabled,
        rate: r.customRate,
      };
    }
    setCommRatesForm(nextComm);
  };

  const closeEditor = () => {
    setEditing(null);
    setForm(null);
    setCommRatesForm({});
    resetError();
  };

  const validation = form ? validateForm(form) : { ok: false, message: null };

  const handleSave = async () => {
    if (!editing || !validation.ok || isSaving) return;
    const payload = { ...validation.value };
    if (hasCommissions) {
      const commissionRatesPayload = [];
      for (const ct of activeCommissions) {
        const entry = commRatesForm[ct.id] ?? { is_enabled: true, rate: "" };
        const isFixedAmount = ct.calc_mode === "fixed_amount";
        let parsedRate = null;
        if (!isFixedAmount) {
          const rawRate = entry.rate;
          if (rawRate !== "" && rawRate !== null && rawRate !== undefined) {
            const n = Number(rawRate);
            if (!Number.isFinite(n) || n < 0) return;
            parsedRate = Math.round(n * 100) / 100;
          }
        }
        commissionRatesPayload.push({
          commission_type_id: ct.id,
          is_enabled: Boolean(entry.is_enabled),
          rate: parsedRate,
        });
        if (ct.code === "fold") {
          payload.fold_rate =
            parsedRate !== null ? parsedRate : Number(ct.default_rate ?? 0);
        }
      }
      payload.commission_rates = commissionRatesPayload;
    }
    const res = await saveProfile(editing.user_id, payload);
    if (res.ok) {
      const label = editing.full_name || editing.username;
      showSuccess(`Saved pay profile for ${label}.`, "Pay Profile Saved");
      setEditing(null);
      setForm(null);
      setCommRatesForm({});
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
                          {hasCommissions ? "Commissions" : "Fold Rate"}
                        </dt>
                        {hasCommissions ? (
                          <dd className="flex flex-wrap gap-1.5 mt-0.5">
                            {activeCommissions.map((ct) => {
                              const info = resolveWorkerCommRate(worker, ct);
                              return (
                                <span
                                  key={ct.id}
                                  className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                                    info.isEnabled
                                      ? "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200"
                                      : "bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-400 line-through"
                                  }`}
                                >
                                  {ct.name}:{" "}
                                  {info.isEnabled
                                    ? ct.calc_mode === "fixed_amount"
                                      ? "On"
                                      : `${formatCurrency(info.effectiveRate)}/${ct.unit_label}`
                                    : "Off"}
                                </span>
                              );
                            })}
                          </dd>
                        ) : (
                          <dd className="font-semibold text-gray-900 dark:text-gray-100">
                            {formatCurrency(worker.fold_rate)}
                            <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
                              {" "}
                              /fold
                            </span>
                          </dd>
                        )}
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

            {hasCommissions ? (
              <div>
                <span className={labelClass}>Commission Rates &amp; Eligibility</span>
                <div className="space-y-2 mt-1">
                  {activeCommissions.map((ct) => {
                    const entry = commRatesForm[ct.id] ?? {
                      is_enabled: true,
                      rate: "",
                    };
                    return (
                      <div
                        key={ct.id}
                        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/60"
                      >
                        <label className="flex items-center gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(entry.is_enabled)}
                            onChange={(e) =>
                              setCommRatesForm((prev) => ({
                                ...prev,
                                [ct.id]: {
                                  ...entry,
                                  is_enabled: e.target.checked,
                                },
                              }))
                            }
                            className="h-4 w-4 rounded border-gray-300 text-yellow-500 focus:ring-yellow-500"
                          />
                          <span className="text-sm font-medium text-gray-800 dark:text-gray-100">
                            {ct.name}
                          </span>
                          {ct.calc_mode !== "fixed_amount" && (
                            <span className="text-xs text-gray-500 dark:text-gray-400">
                              (/{ct.unit_label})
                            </span>
                          )}
                        </label>
                        {ct.calc_mode === "fixed_amount" ? (
                          <span className="text-xs text-gray-500 dark:text-gray-400">
                            Per-item ₱ (Inventory)
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-gray-500 dark:text-gray-400">
                              ₱
                            </span>
                            <input
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="0.01"
                              aria-label={`${ct.name} rate`}
                              placeholder={`Default: ${Number(ct.default_rate ?? 0).toFixed(2)}`}
                              value={entry.rate}
                              disabled={!entry.is_enabled}
                              onChange={(e) =>
                                setCommRatesForm((prev) => ({
                                  ...prev,
                                  [ct.id]: {
                                    ...entry,
                                    rate: e.target.value,
                                  },
                                }))
                              }
                              className="w-36 min-h-9 px-2 py-1 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-gray-100 disabled:opacity-50"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  Leave rate blank to use the shop default. Uncheck to exclude this
                  worker from a commission pool.
                </p>
              </div>
            ) : (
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
            )}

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
