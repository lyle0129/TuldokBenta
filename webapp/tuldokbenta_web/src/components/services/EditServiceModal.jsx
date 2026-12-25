// components/services/EditServiceModal.jsx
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

/**
 * Editing a service.
 *
 * Only changed fields are sent — the page used to spread the whole row into
 * the PUT body, so opening and saving with no edits rewrote every column.
 */
const buildInitialCommissions = (service, commissionTypes) => {
  const map = {};
  const existing = Array.isArray(service?.commissions) ? service.commissions : [];
  for (const ct of commissionTypes) {
    const found = existing.find(
      (c) =>
        Number(c.commission_type_id) === Number(ct.id) ||
        (c.code && c.code === ct.code)
    );
    if (found) {
      map[ct.id] = {
        enabled: Boolean(found.is_enabled),
        units: String(found.units_per_qty ?? 1),
      };
    } else if (ct.code === "fold" && Number(service?.fold_count) > 0) {
      map[ct.id] = { enabled: true, units: String(service.fold_count) };
    } else {
      map[ct.id] = { enabled: false, units: "1" };
    }
  }
  return map;
};

const EMPTY_COMMISSION_TYPES = [];

const EditServiceModal = ({
  service,
  onClose,
  onSubmit,
  classifications = [],
  commissionTypes = EMPTY_COMMISSION_TYPES,
  isSubmitting = false,
  errorMessage = null,
}) => {
  const [form, setForm] = useState(null);
  const hasCommissionTypes =
    Array.isArray(commissionTypes) && commissionTypes.length > 0;

  useEffect(() => {
    setForm(
      service
        ? {
            service_name: service.service_name ?? "",
            price: String(service.price ?? ""),
            fold_count: String(service.fold_count ?? 0),
            freebies: service.freebies ?? [],
            commissions: hasCommissionTypes
              ? buildInitialCommissions(service, commissionTypes)
              : {},
          }
        : null
    );
  }, [service, commissionTypes, hasCommissionTypes]);

  if (!service || !form) return null;

  const name = form.service_name.trim();
  const price = Number(form.price);
  const foldCount = form.fold_count === "" ? NaN : Number(form.fold_count);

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
    form.price !== "" &&
    Number.isFinite(price) &&
    price >= 0 &&
    commissionsValid &&
    (hasCommissionTypes ||
      (Number.isInteger(foldCount) && foldCount >= 0 && foldCount <= 1000));

  const renamed = name !== service.service_name;

  const toggleFreebie = (cls) =>
    setForm({
      ...form,
      freebies: form.freebies.includes(cls)
        ? form.freebies.filter((c) => c !== cls)
        : [...form.freebies, cls],
    });

  const toggleCommission = (ct) => {
    const prev = form.commissions[ct.id];
    setForm({
      ...form,
      commissions: {
        ...form.commissions,
        [ct.id]: {
          enabled: !prev?.enabled,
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

  const freebiesChanged =
    JSON.stringify(form.freebies) !== JSON.stringify(service.freebies ?? []);

  const submit = () => {
    if (!isValid || isSubmitting) return;

    const updates = {};
    if (renamed) updates.service_name = name;
    if (price !== Number(service.price)) updates.price = price;
    if (hasCommissionTypes) {
      updates.commissions = commissionTypes.map((ct) => {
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
      if (foldCt) {
        const foldEntry = form.commissions[foldCt.id];
        const syncedFoldCount = foldEntry?.enabled
          ? Math.min(1000, Math.max(0, Math.round(Number(foldEntry.units) || 0)))
          : 0;
        if (syncedFoldCount !== Number(service.fold_count ?? 0)) {
          updates.fold_count = syncedFoldCount;
        }
      }
    } else if (foldCount !== Number(service.fold_count ?? 0)) {
      updates.fold_count = foldCount;
    }
    if (freebiesChanged) updates.freebies = form.freebies;

    onSubmit(service.id, updates);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit Service"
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
          <label className={labelClass} htmlFor="edit-service-name">
            Service Name
          </label>
          <input
            id="edit-service-name"
            type="text"
            value={form.service_name}
            onChange={(e) => setForm({ ...form, service_name: e.target.value })}
            className={`${inputClass} focus:ring-yellow-500`}
          />
          {renamed && (
            <p className={`${noticeClass} mt-2`}>
              Renaming breaks the link to this service on any unpaid open sale —
              sale lines reference services by name.
            </p>
          )}
        </div>

        <div>
          <label className={labelClass} htmlFor="edit-service-price">
            Price (₱)
          </label>
          <input
            id="edit-service-price"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={form.price}
            onChange={(e) => setForm({ ...form, price: e.target.value })}
            className={`${inputClass} focus:ring-yellow-500`}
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
                        className="h-4 w-4 rounded border-gray-300 text-yellow-500 focus:ring-yellow-500"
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
            <label className={labelClass} htmlFor="edit-service-fold-count">
              Fold Count
            </label>
            <input
              id="edit-service-fold-count"
              type="number"
              inputMode="numeric"
              min="0"
              max="1000"
              step="1"
              value={form.fold_count}
              onChange={(e) => setForm({ ...form, fold_count: e.target.value })}
              className={`${inputClass} focus:ring-yellow-500`}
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

export default EditServiceModal;
