// pages/ShopSettings.jsx
import { useEffect, useState } from "react";
import { useShopProfile } from "../hooks/useShopProfile";
import { useFeedback } from "../context/FeedbackContext";
import { useInventory } from "../hooks/useInventory";
import { useServices } from "../hooks/useServices";
import { useOfflineCatalog } from "../hooks/useOfflineCatalog";
import ShopProfileFields from "../components/admin/ShopProfileFields";
import ReceiptPreview from "../components/shared/ReceiptPreview";
import {
  labelClass,
  inputClass,
  alertClass,
  noticeClass,
  submitButtonClass,
} from "../components/shared/fieldStyles";
import { formatDateTime } from "../utils/format";
import {
  DEFAULT_OFFLINE_CONFIG,
  normalizeOfflineConfig,
  toggleOfflineId,
} from "../utils/offlineConfig";
import { profileBody, profileFrom, profilePreview } from "../utils/shopProfile";

/**
 * A manager editing their own shop's receipt.
 *
 * Reachable from the "Manage" group, so manager-and-up — the route's guard is
 * derived from navItems' `rolesForPath`, and the server refuses a worker's PUT
 * regardless.
 *
 * The preview beside the form is the real print document in a frame, so what is
 * on screen is exactly what the printer produces. That is the whole point of the
 * page: correcting a typo without burning a test receipt.
 */
const ShopSettings = () => {
  const {
    shopProfile,
    isLoading,
    error,
    mutationError,
    isMutating,
    updateProfile,
    uploadLogo,
    removeLogo,
  } = useShopProfile();
  const { inventory } = useInventory();
  const { services } = useServices();
  const {
    lastSyncedAt,
    refresh: refreshOfflineCatalog,
    isRefreshing: isSyncingOffline,
    error: offlineSyncError,
  } = useOfflineCatalog();

  const [form, setForm] = useState(null);

  // undefined = untouched, null = cleared, File = newly picked. Three states,
  // because "leave the logo alone" and "remove the logo" are different saves.
  const [pendingLogo, setPendingLogo] = useState(undefined);

  const [warning, setWarning] = useState(null);
  const [saved, setSaved] = useState(false);
  const { showSuccess, showError } = useFeedback();

  // Seeded once the profile lands, and re-seeded whenever the server's copy
  // changes underneath — after a save, or after a switch to another shop.
  useEffect(() => {
    if (shopProfile) {
      setForm({
        name: shopProfile.name ?? "",
        ...profileFrom(shopProfile),
        offline_config: normalizeOfflineConfig(shopProfile.offline_config),
      });
      setPendingLogo(undefined);
    }
  }, [shopProfile]);

  if (isLoading || !form) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
          Loading receipt settings…
        </p>
      </div>
    );
  }

  const name = form.name.trim();
  const offlineConfig = form.offline_config ?? DEFAULT_OFFLINE_CONFIG;
  const trimmedOfflinePrefix = String(
    offlineConfig.invoice_prefix_override ?? ""
  ).trim();
  const offlinePrefixTooLong = trimmedOfflinePrefix.length > 10;
  const isValid = name !== "" && !offlinePrefixTooLong;

  const fallbackPrefix = form.invoice_prefix?.trim() || "INV-";
  const effectiveOfflinePrefix = trimmedOfflinePrefix || fallbackPrefix;
  const offlinePrefixPreview = `${effectiveOfflinePrefix}0001`;

  const pickLogo = (file, dataUrl) => {
    setSaved(false);
    setPendingLogo(file);
    setForm((current) => ({ ...current, logo_data_url: dataUrl }));
  };

  const change = (next) => {
    setSaved(false);
    setForm(next);
  };

  const updateOfflineConfig = (nextOfflineConfig) => {
    change({ ...form, offline_config: nextOfflineConfig });
  };

  const handleToggleOfflineId = (targetKey, oppositeKey, id) => {
    const toggled = toggleOfflineId(offlineConfig, targetKey, oppositeKey, id);
    updateOfflineConfig({
      ...toggled,
      invoice_prefix_override: offlineConfig.invoice_prefix_override,
    });
  };

  const save = async () => {
    if (!isValid || isMutating) return;

    setWarning(null);
    setSaved(false);

    const updated = await updateProfile({
      name,
      ...profileBody(form),
      offline_config: normalizeOfflineConfig(offlineConfig),
    });
    if (!updated) {
      showError("Could not save receipt settings.", "Save Failed");
      return;
    }

    // The logo is its own request, made after the profile save so that a
    // rejected image cannot also lose the address that was just typed.
    if (pendingLogo !== undefined) {
      const ok = pendingLogo ? await uploadLogo(pendingLogo) : await removeLogo();
      if (!ok) {
        showError("Could not update shop logo.", "Logo Update Failed");
        return;
      }
      setPendingLogo(undefined);
    }

    // Stays on screen rather than closing anything — this is a page, not a
    // modal, and the sentence about the invoice prefix is the whole reason the
    // server bothers to send it.
    setWarning(updated.warning ?? null);
    setSaved(true);
    if (!updated.warning) {
      showSuccess(
        "Saved. New receipts print with these details.",
        "Settings Saved"
      );
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <h1 className="text-2xl sm:text-3xl font-bold mb-2 text-gray-800 dark:text-gray-100">
        Receipt Settings
      </h1>
      <p className="text-sm text-gray-600 dark:text-gray-400 mb-5">
        What every receipt this shop prints carries at the top and the bottom.
      </p>

      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 transition-colors">
        {error && (
          <p role="alert" className={`${alertClass} mb-4`}>
            {error}
          </p>
        )}

        {mutationError && (
          <div role="alert" className={`${alertClass} mb-4`}>
            {mutationError}
          </div>
        )}

        {warning && (
          <div role="status" className={`${noticeClass} mb-4`}>
            {warning}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <div>
              <label className={labelClass} htmlFor="shop-settings-name">
                Shop Name
              </label>
              <input
                id="shop-settings-name"
                type="text"
                value={form.name}
                onChange={(e) => change({ ...form, name: e.target.value })}
                className={inputClass}
              />
            </div>

            <ShopProfileFields
              form={form}
              onChange={change}
              onPickLogo={pickLogo}
              idPrefix="shop-settings"
              disabled={isMutating}
            />

            <div className="pt-2">
              <button
                type="submit"
                disabled={!isValid || isMutating}
                className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
              >
                {isMutating ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </form>

          <ReceiptPreview
            shop={profilePreview(form, form.name)}
            className="lg:sticky lg:top-6 self-start"
          />
        </div>
      </div>

      {/* Offline Mode Configuration (ADR-006) */}
      <section
        aria-labelledby="offline-mode-heading"
        className="mt-6 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 transition-colors space-y-5"
      >
        <div>
          <h2
            id="offline-mode-heading"
            className="text-xl font-bold text-gray-800 dark:text-gray-100"
          >
            Offline Mode
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            Control offline sales availability, receipt prefix override, and
            which items or services are pinned or hidden when offline.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700">
          <div className="text-sm">
            <p className="font-medium text-gray-800 dark:text-gray-200">
              Device Offline Cache
            </p>
            <p className="text-gray-500 dark:text-gray-400">
              {lastSyncedAt
                ? `Last synced on this device: ${formatDateTime(lastSyncedAt)}`
                : "Not synced on this device yet."}
            </p>
          </div>
          <button
            type="button"
            onClick={refreshOfflineCatalog}
            disabled={isSyncingOffline}
            className="px-4 min-h-11 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors whitespace-nowrap"
          >
            {isSyncingOffline ? "Syncing…" : "Sync Now"}
          </button>
        </div>

        {offlineSyncError && (
          <p role="alert" className={alertClass}>
            {offlineSyncError}
          </p>
        )}

        <div className="flex items-center gap-3">
          <input
            id="shop-settings-offline-enabled"
            type="checkbox"
            checked={Boolean(offlineConfig.enabled)}
            onChange={(e) =>
              updateOfflineConfig({
                ...offlineConfig,
                enabled: e.target.checked,
              })
            }
            disabled={isMutating}
            className="h-5 w-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
          />
          <label
            htmlFor="shop-settings-offline-enabled"
            className="text-sm font-medium text-gray-800 dark:text-gray-200"
          >
            Enable Offline Sales for this shop
          </label>
        </div>

        <div className="max-w-md">
          <label className={labelClass} htmlFor="shop-settings-offline-prefix">
            Offline Invoice Prefix Override (optional)
          </label>
          <input
            id="shop-settings-offline-prefix"
            type="text"
            maxLength={10}
            placeholder={`Defaults to ${fallbackPrefix}`}
            value={offlineConfig.invoice_prefix_override ?? ""}
            onChange={(e) =>
              updateOfflineConfig({
                ...offlineConfig,
                invoice_prefix_override: e.target.value,
              })
            }
            disabled={isMutating}
            className={`${inputClass} font-mono`}
          />
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            Preview:{" "}
            <span className="font-mono font-semibold text-gray-700 dark:text-gray-200">
              {offlinePrefixPreview}
            </span>{" "}
            (max 10 characters; leave blank to use {fallbackPrefix})
          </p>
          {offlinePrefixTooLong && (
            <p className="mt-1 text-xs text-red-600 dark:text-red-400">
              Offline invoice prefix must be 10 characters or fewer.
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div>
            <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-200 mb-2">
              Services ({services.length})
            </h3>
            {services.length === 0 ? (
              <p className="text-xs text-gray-500 dark:text-gray-400 italic">
                No services configured for this shop yet.
              </p>
            ) : (
              <ul className="divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded-lg max-h-64 overflow-y-auto">
                {services.map((svc) => {
                  const isPinned = offlineConfig.pinned_service_ids.includes(svc.id);
                  const isExcluded = offlineConfig.excluded_service_ids.includes(svc.id);
                  return (
                    <li
                      key={svc.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                    >
                      <span className="truncate text-gray-800 dark:text-gray-200">
                        {svc.service_name}
                      </span>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <button
                          type="button"
                          aria-pressed={isPinned}
                          aria-label={`Pin ${svc.service_name}`}
                          onClick={() =>
                            handleToggleOfflineId(
                              "pinned_service_ids",
                              "excluded_service_ids",
                              svc.id
                            )
                          }
                          disabled={isMutating}
                          className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                            isPinned
                              ? "bg-blue-600 text-white border-blue-600"
                              : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
                          }`}
                        >
                          {isPinned ? "Pinned" : "Pin"}
                        </button>
                        <button
                          type="button"
                          aria-pressed={isExcluded}
                          aria-label={`Exclude ${svc.service_name}`}
                          onClick={() =>
                            handleToggleOfflineId(
                              "excluded_service_ids",
                              "pinned_service_ids",
                              svc.id
                            )
                          }
                          disabled={isMutating}
                          className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                            isExcluded
                              ? "bg-red-600 text-white border-red-600"
                              : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
                          }`}
                        >
                          {isExcluded ? "Excluded" : "Exclude"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div>
            <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-200 mb-2">
              Inventory Items ({inventory.length})
            </h3>
            {inventory.length === 0 ? (
              <p className="text-xs text-gray-500 dark:text-gray-400 italic">
                No inventory items configured for this shop yet.
              </p>
            ) : (
              <ul className="divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded-lg max-h-64 overflow-y-auto">
                {inventory.map((item) => {
                  const isPinned = offlineConfig.pinned_item_ids.includes(item.id);
                  const isExcluded = offlineConfig.excluded_item_ids.includes(item.id);
                  return (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                    >
                      <span className="truncate text-gray-800 dark:text-gray-200">
                        {item.item_name}
                      </span>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <button
                          type="button"
                          aria-pressed={isPinned}
                          aria-label={`Pin ${item.item_name}`}
                          onClick={() =>
                            handleToggleOfflineId(
                              "pinned_item_ids",
                              "excluded_item_ids",
                              item.id
                            )
                          }
                          disabled={isMutating}
                          className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                            isPinned
                              ? "bg-blue-600 text-white border-blue-600"
                              : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
                          }`}
                        >
                          {isPinned ? "Pinned" : "Pin"}
                        </button>
                        <button
                          type="button"
                          aria-pressed={isExcluded}
                          aria-label={`Exclude ${item.item_name}`}
                          onClick={() =>
                            handleToggleOfflineId(
                              "excluded_item_ids",
                              "pinned_item_ids",
                              item.id
                            )
                          }
                          disabled={isMutating}
                          className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                            isExcluded
                              ? "bg-red-600 text-white border-red-600"
                              : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700"
                          }`}
                        >
                          {isExcluded ? "Excluded" : "Exclude"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="pt-2">
          <button
            type="button"
            onClick={save}
            disabled={!isValid || isMutating}
            className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
          >
            {isMutating ? "Saving…" : "Save Offline Settings"}
          </button>
        </div>
      </section>
    </div>
  );
};

export default ShopSettings;
