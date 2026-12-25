// components/services/AddServiceModal.jsx
import { useEffect, useState } from "react";
import Modal from "../shared/Modal";
import FreebiePicker from "./FreebiePicker";
import {
  labelClass,
  inputClass,
  alertClass,
  noticeClass,
  cancelButtonClass,
  submitButtonClass,
} from "../shared/fieldStyles";

const EMPTY = {
  service_name: "",
  price: "",
  fold_count: "0",
  freebies: [],
  commissions: {},
};

const AddServiceModal = ({
  open,
  onClose,
  onSubmit,
  classifications = [],
  commissionTypes = [],
  existingNames = [],
  isSubmitting = false,
  errorMessage = null,
}) => {
  const [form, setForm] = useState(EMPTY);

  useEffect(() => {
    if (open) setForm(EMPTY);
  }, [open]);

  const hasCommissionTypes =
    Array.isArray(commissionTypes) && commissionTypes.length > 0;

  const name = form.service_name.trim();
  const price = Number(form.price);
  const foldCount = form.fold_count === "" ? NaN : Number(form.fold_count);

  // service_name is UNIQUE in the schema, so a duplicate is a server error
  // rather than an upsert. Cheaper to catch it here than to submit and fail.
  const duplicate = existingNames.some(
    (existing) => existing.toLowerCase() === name.toLowerCase()
  );

  const commissionsValid =
    !hasCommissionTypes ||
    commissionTypes.every((ct) => {
      const entry = form.commissions[ct.id];
      if (!entry?.enabled) return true;
      const u = Number(entry.units);
      return Number.isFinite(u) && u > 0 && u <= 1000;
    });

  const isValid =
    name !== "" &&
    !duplicate &&
    form.price !== "" &&
    Number.isFinite(price) &&
    price >= 0 &&
    commissionsValid &&
    (hasCommissionTypes ||
      (Number.isInteger(foldCount) && foldCount >= 0 && foldCount <= 1000));

  const toggleFreebie = (cls) =>
    setForm({
      ...form,
      freebies: form.freebies.includes(cls)
        ? form.freebies.filter((c) => c !== cls)
        : [...form.freebies, cls],
    });

  const toggleCommission = (ct) => {
    const prev = form.commissions[ct.id];
    const nextEnabled = !prev?.enabled;
    setForm({
      ...form,
      commissions: {
        ...form.commissions,
        [ct.id]: {
          enabled: nextEnabled,
          units: prev?.units ?? "1",
        },
      },
    });
  };

  const setCommissionUnits = (ctId, value) => {
    setForm({
      ...form,
      commissions: {
        ...form.commissions,
        [ctId]: {
          enabled: true,
          units: value,
        },
      },
    });
  };

  const submit = () => {
    if (!isValid || isSubmitting) return;
    if (hasCommissionTypes) {
      const commissionsPayload = commissionTypes.map((ct) => {
        const entry = form.commissions[ct.id];
        const enabled = Boolean(entry?.enabled);
        const units = Number(entry?.units);
        return {
          commission_type_id: ct.id,
          is_enabled: enabled,
          units_per_qty: enabled && Number.isFinite(units) && units > 0 ? units : 1,
        };
      });
      const foldCt = commissionTypes.find((ct) => ct.code === "fold");
      const foldEntry = foldCt ? form.commissions[foldCt.id] : null;
      const syncedFoldCount = foldEntry?.enabled
        ? Math.min(1000, Math.max(0, Math.round(Number(foldEntry.units) || 0)))
        : 0;
      onSubmit({
        service_name: name,
        price,
        fold_count: syncedFoldCount,
        commissions: commissionsPayload,
        freebies: form.freebies,
      });
      return;
    }
    onSubmit({
      service_name: name,
      price,
      fold_count: foldCount,
      freebies: form.freebies,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New Service"
      accent="blue"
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
            className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
          >
            {isSubmitting ? "Saving…" : "Add Service"}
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
          <label className={labelClass} htmlFor="add-service-name">
            Service Name
          </label>
          <input
            id="add-service-name"
            type="text"
            autoFocus
            value={form.service_name}
            onChange={(e) => setForm({ ...form, service_name: e.target.value })}
            className={inputClass}
          />
          {duplicate && (
            <p className={`${noticeClass} mt-2`}>
              A service called “{name}” already exists. Edit that one instead.
            </p>
          )}
        </div>

        <div>
          <label className={labelClass} htmlFor="add-service-price">
            Price (₱)
          </label>
          <input
            id="add-service-price"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })}
            placeholder="0.00"
            className={inputClass}
          />
        </div>

        {hasCommissionTypes ? (
          <div>
            <span className={labelClass}>Triggered Commissions</span>
            <div className="space-y-2 mt-1">
              {commissionTypes.map((ct) => {
                const entry = form.commissions[ct.id] ?? {
                  enabled: false,
                  units: "1",
                };
                return (
                  <div
                    key={ct.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/60"
                  >
                    <label className="flex items-center gap-2.5 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(entry.enabled)}
                        onChange={() => toggleCommission(ct)}
                        className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="text-sm font-medium text-gray-800 dark:text-gray-100 truncate">
                        {ct.name}
                      </span>
                      {ct.split_mode === "manual" && (
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                          manual
                        </span>
                      )}
                    </label>
                    {entry.enabled && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0.01"
                          max="1000"
                          step="0.01"
                          aria-label={`${ct.name} units per qty`}
                          value={entry.units}
                          onChange={(e) =>
                            setCommissionUnits(ct.id, e.target.value)
                          }
                          className="w-20 min-h-9 px-2 py-1 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-sm text-right text-gray-900 dark:text-gray-100"
                        />
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {ct.unit_label}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Select which commissions trigger per service sold.
            </p>
          </div>
        ) : (
          <div>
            <label className={labelClass} htmlFor="add-service-fold-count">
              Fold Count
            </label>
            <input
              id="add-service-fold-count"
              type="number"
              inputMode="numeric"
              min="0"
              max="1000"
              step="1"
              value={form.fold_count}
              onChange={(e) => setForm({ ...form, fold_count: e.target.value })}
              className={inputClass}
            />
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Folds credited per load for worker payroll; leave 0 if not applicable.
            </p>
          </div>
        )}

        <div>
          <span className={labelClass}>Freebies Included</span>
          <FreebiePicker
            classifications={classifications}
            selected={form.freebies}
            onToggle={toggleFreebie}
          />
        </div>
      </form>
    </Modal>
  );
};

export default AddServiceModal;
