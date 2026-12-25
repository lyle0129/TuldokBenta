// components/inventory/LowStockSettingsModal.jsx
import { useEffect, useMemo, useState } from "react";
import { Bell, Search } from "lucide-react";
import Modal from "../shared/Modal";
import {
  alertClass,
  cancelButtonClass,
  inputClass,
  labelClass,
  submitButtonClass,
} from "../shared/fieldStyles";
import {
  REMINDER_PRESET_HOURS,
  normalizeLowStockConfig,
} from "../../utils/lowStock";

const ROLE_OPTIONS = [
  { id: "super_admin", label: "Super Admin" },
  { id: "manager", label: "Manager" },
  { id: "worker", label: "Worker / Shop Phone" },
];

const formatPresetLabel = (hours) => (hours === 1 ? "1h" : `${hours}h`);

/**
 * Configures shop-wide low-stock alert settings (frequency, default threshold,
 * roles, smart early alert) and bulk per-item notify/threshold overrides.
 */
const LowStockSettingsModal = ({
  open,
  onClose,
  shopProfile,
  inventory = [],
  onSaveShopConfig,
  onSaveItems,
  isSubmitting = false,
  errorMessage = null,
}) => {
  const [config, setConfig] = useState(() =>
    normalizeLowStockConfig(shopProfile?.low_stock_config)
  );
  const [itemDrafts, setItemDrafts] = useState({});
  const [search, setSearch] = useState("");
  const [validationError, setValidationError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setConfig(normalizeLowStockConfig(shopProfile?.low_stock_config));
    const nextDrafts = {};
    for (const item of inventory) {
      nextDrafts[item.id] = {
        low_stock_notify: item.low_stock_notify !== false,
        low_stock_threshold:
          item.low_stock_threshold !== null &&
          item.low_stock_threshold !== undefined
            ? String(item.low_stock_threshold)
            : "",
      };
    }
    setItemDrafts(nextDrafts);
    setSearch("");
    setValidationError(null);
  }, [open, shopProfile, inventory]);

  const filteredItems = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return inventory;
    return inventory.filter(
      (item) =>
        item.item_name?.toLowerCase().includes(term) ||
        item.item_classification?.toLowerCase().includes(term)
    );
  }, [inventory, search]);

  const toggleRole = (roleId) => {
    setConfig((prev) => {
      const has = prev.notify_roles.includes(roleId);
      const notify_roles = has
        ? prev.notify_roles.filter((r) => r !== roleId)
        : [...prev.notify_roles, roleId];
      return { ...prev, notify_roles };
    });
  };

  const setItemDraft = (id, patch) => {
    setItemDrafts((prev) => ({
      ...prev,
      [id]: {
        low_stock_notify: prev[id]?.low_stock_notify ?? true,
        low_stock_threshold: prev[id]?.low_stock_threshold ?? "",
        ...patch,
      },
    }));
  };

  const setAllNotify = (notify) => {
    setItemDrafts((prev) => {
      const next = { ...prev };
      for (const item of inventory) {
        next[item.id] = {
          low_stock_notify: notify,
          low_stock_threshold: next[item.id]?.low_stock_threshold ?? "",
        };
      }
      return next;
    });
  };

  const handleSave = async () => {
    setValidationError(null);

    const defaultThreshold = Number(config.default_threshold);
    if (
      config.default_threshold === "" ||
      !Number.isInteger(defaultThreshold) ||
      defaultThreshold < 0 ||
      defaultThreshold > 100000
    ) {
      setValidationError(
        "Default threshold must be a whole number between 0 and 100000."
      );
      return;
    }

    const reminderHours = Number(config.reminder_interval_hours);
    if (
      config.reminder_interval_hours === "" ||
      !Number.isFinite(reminderHours) ||
      reminderHours < 0.25 ||
      reminderHours > 168
    ) {
      setValidationError(
        "Reminder interval must be between 0.25 and 168 hours."
      );
      return;
    }

    const changedItems = [];
    for (const item of inventory) {
      const draft = itemDrafts[item.id];
      if (!draft) continue;

      let thresholdVal = null;
      if (draft.low_stock_threshold !== "") {
        const n = Number(draft.low_stock_threshold);
        if (!Number.isInteger(n) || n < 0 || n > 100000) {
          setValidationError(
            `Threshold for "${item.item_name}" must be blank or a whole number of 0 or more.`
          );
          return;
        }
        thresholdVal = n;
      }

      const origNotify = item.low_stock_notify !== false;
      const origThreshold =
        item.low_stock_threshold !== null &&
        item.low_stock_threshold !== undefined
          ? Number(item.low_stock_threshold)
          : null;

      if (
        draft.low_stock_notify !== origNotify ||
        thresholdVal !== origThreshold
      ) {
        changedItems.push({
          id: Number(item.id),
          low_stock_notify: Boolean(draft.low_stock_notify),
          low_stock_threshold: thresholdVal,
        });
      }
    }

    const nextShopConfig = {
      enabled: Boolean(config.enabled),
      default_threshold: defaultThreshold,
      reminder_interval_hours: Math.round(reminderHours * 100) / 100,
      include_out_of_stock: Boolean(config.include_out_of_stock),
      notify_roles: config.notify_roles,
      smart_new_items: Boolean(config.smart_new_items),
    };

    const origConfig = normalizeLowStockConfig(shopProfile?.low_stock_config);
    const shopChanged =
      JSON.stringify(nextShopConfig) !== JSON.stringify(origConfig);

    if (shopChanged && onSaveShopConfig) {
      const ok = await onSaveShopConfig(nextShopConfig);
      if (!ok) return;
    }

    if (changedItems.length > 0 && onSaveItems) {
      const ok = await onSaveItems(changedItems);
      if (!ok) return;
    }

    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Low-Stock Alert Settings"
      accent="blue"
      size="xl"
      variant="sheet"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
          <button type="button" onClick={onClose} className={cancelButtonClass}>
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSubmitting}
            className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
          >
            {isSubmitting ? "Saving…" : "Save Alert Settings"}
          </button>
        </div>
      }
    >
      {(validationError || errorMessage) && (
        <div role="alert" className={`${alertClass} mb-4`}>
          {validationError || errorMessage}
        </div>
      )}

      <div className="space-y-6">
        {/* Shop-wide settings */}
        <section className="space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-gray-800 dark:text-gray-100">
            <Bell
              size={16}
              className="text-amber-500 dark:text-amber-400"
              aria-hidden="true"
            />
            Shop Popup Engine
          </div>

          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(config.enabled)}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, enabled: e.target.checked }))
              }
              className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <span className="text-sm font-medium text-gray-800 dark:text-gray-100">
              Enable low-stock popup alerts
            </span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass} htmlFor="low-stock-default-threshold">
                Default low-stock threshold
              </label>
              <input
                id="low-stock-default-threshold"
                type="number"
                inputMode="numeric"
                min="0"
                max="100000"
                step="1"
                value={config.default_threshold}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    default_threshold: e.target.value,
                  }))
                }
                className={inputClass}
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                Used for any item without a custom threshold.
              </p>
            </div>

            <div>
              <label className={labelClass} htmlFor="low-stock-interval-hours">
                Popup frequency (hours)
              </label>
              <input
                id="low-stock-interval-hours"
                type="number"
                inputMode="decimal"
                min="0.25"
                max="168"
                step="0.25"
                value={config.reminder_interval_hours}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    reminder_interval_hours: e.target.value,
                  }))
                }
                className={inputClass}
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {REMINDER_PRESET_HOURS.map((hrs) => {
                  const active = Number(config.reminder_interval_hours) === hrs;
                  return (
                    <button
                      key={hrs}
                      type="button"
                      onClick={() =>
                        setConfig((prev) => ({
                          ...prev,
                          reminder_interval_hours: hrs,
                        }))
                      }
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                        active
                          ? "bg-blue-600 border-blue-600 text-white"
                          : "bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                      }`}
                    >
                      {formatPresetLabel(hrs)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(config.include_out_of_stock)}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    include_out_of_stock: e.target.checked,
                  }))
                }
                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-sm text-gray-700 dark:text-gray-200">
                Include out-of-stock items (0 stock) in popup
              </span>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(config.smart_new_items)}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    smart_new_items: e.target.checked,
                  }))
                }
                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-sm text-gray-700 dark:text-gray-200">
                Re-notify early when a new item drops below its threshold
              </span>
            </label>
          </div>

          <div>
            <p className={labelClass}>Show popup to</p>
            <div className="flex flex-wrap gap-3">
              {ROLE_OPTIONS.map((role) => (
                <label
                  key={role.id}
                  className="inline-flex items-center gap-2 px-3 min-h-10 rounded-md border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={config.notify_roles.includes(role.id)}
                    onChange={() => toggleRole(role.id)}
                    className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-sm text-gray-800 dark:text-gray-100">
                    {role.label}
                  </span>
                </label>
              ))}
            </div>
          </div>
        </section>

        {/* Per-item bulk matrix */}
        <section className="pt-4 border-t border-gray-200 dark:border-gray-700 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
                Per-Item Notifications &amp; Thresholds
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Uncheck items that do not need low-stock alerts (no notif). Leave
                threshold blank to use the shop default ({config.default_threshold}).
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-xs">
              <button
                type="button"
                onClick={() => setAllNotify(true)}
                className="px-2.5 py-1 rounded border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/40 font-medium"
              >
                Notify All
              </button>
              <button
                type="button"
                onClick={() => setAllNotify(false)}
                className="px-2.5 py-1 rounded border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 font-medium"
              >
                Mute All
              </button>
            </div>
          </div>

          {inventory.length > 0 && (
            <div className="relative">
              <Search
                size={15}
                aria-hidden="true"
                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
              />
              <input
                type="text"
                aria-label="Filter items in low-stock settings"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search items…"
                className={`${inputClass} pl-9`}
              />
            </div>
          )}

          {inventory.length === 0 ? (
            <p className="py-6 text-center text-sm italic text-gray-500 dark:text-gray-400">
              No inventory items yet.
            </p>
          ) : (
            <div className="max-h-72 overflow-y-auto divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded-lg">
              {filteredItems.map((item) => {
                const draft = itemDrafts[item.id] ?? {
                  low_stock_notify: item.low_stock_notify !== false,
                  low_stock_threshold:
                    item.low_stock_threshold !== null &&
                    item.low_stock_threshold !== undefined
                      ? String(item.low_stock_threshold)
                      : "",
                };
                const stock = Number(item.stock) || 0;

                return (
                  <div
                    key={item.id}
                    className={`p-3 flex flex-col sm:flex-row sm:items-center gap-3 ${
                      draft.low_stock_notify
                        ? "bg-white dark:bg-gray-800"
                        : "bg-gray-50/80 dark:bg-gray-900/40 opacity-75"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                        {item.item_name}
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {item.item_classification
                          ? `${item.item_classification} · `
                          : ""}
                        Stock: {stock}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 cursor-pointer whitespace-nowrap">
                        <input
                          type="checkbox"
                          aria-label={`Notify low stock for ${item.item_name}`}
                          checked={Boolean(draft.low_stock_notify)}
                          onChange={(e) =>
                            setItemDraft(item.id, {
                              low_stock_notify: e.target.checked,
                            })
                          }
                          className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                        />
                        {draft.low_stock_notify ? "Notify" : "No notif"}
                      </label>

                      <input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        max="100000"
                        step="1"
                        disabled={!draft.low_stock_notify}
                        aria-label={`Low-stock threshold for ${item.item_name}`}
                        value={draft.low_stock_threshold}
                        onChange={(e) =>
                          setItemDraft(item.id, {
                            low_stock_threshold: e.target.value,
                          })
                        }
                        placeholder={`Default (${config.default_threshold})`}
                        className="w-28 min-h-9 px-2.5 py-1 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-xs text-gray-800 dark:text-gray-100 disabled:opacity-50"
                      />
                    </div>
                  </div>
                );
              })}

              {filteredItems.length === 0 && (
                <p className="py-4 text-center text-sm italic text-gray-500 dark:text-gray-400">
                  No items match &ldquo;{search}&rdquo;.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
};

export default LowStockSettingsModal;
