// components/admin/AddShopModal.jsx
import { useEffect, useState } from "react";
import Modal from "../shared/Modal";
import ReceiptPreview from "../shared/ReceiptPreview";
import ShopProfileFields from "./ShopProfileFields";
import { emptyProfile, profileBody, profilePreview } from "../../utils/shopProfile";
// The shop slug and a payment method's code are normalised by the same rule on
// the server, so they share the one implementation here too.
import { slugifyCode } from "../../utils/paymentMethods";
import {
  labelClass,
  inputClass,
  alertClass,
  noticeClass,
  cancelButtonClass,
  submitButtonClass,
} from "../shared/fieldStyles";

const EMPTY = { name: "", slug: "", ...emptyProfile };

/**
 * Opening a branch.
 *
 * The slug follows the name until it is edited by hand — the same pattern as
 * AddPaymentMethodModal, and for a stronger reason: a shop's slug is frozen the
 * moment it is saved, because every row in five tables is filed under that
 * shop and the server refuses to change it afterwards.
 */
const AddShopModal = ({
  open,
  onClose,
  onSubmit,
  shops = [],
  existingSlugs = [],
  isSubmitting = false,
  errorMessage = null,
}) => {
  const [form, setForm] = useState(EMPTY);
  const [slugTouched, setSlugTouched] = useState(false);
  const [templateShopId, setTemplateShopId] = useState("");
  const [copyInventory, setCopyInventory] = useState(true);
  const [copyServices, setCopyServices] = useState(true);
  const [copyStock, setCopyStock] = useState(false);

  // The shop has no id to upload against yet, so the picked file is held here
  // and sent by the page immediately after the create returns one.
  const [pendingLogo, setPendingLogo] = useState(null);

  useEffect(() => {
    if (open) {
      setForm(EMPTY);
      setSlugTouched(false);
      setTemplateShopId("");
      setCopyInventory(true);
      setCopyServices(true);
      setCopyStock(false);
      setPendingLogo(null);
    }
  }, [open]);

  const name = form.name.trim();
  const slug = slugTouched ? slugifyCode(form.slug) : slugifyCode(name);
  const duplicate = existingSlugs.includes(slug);
  const templateSelectionValid =
    !templateShopId || copyInventory || copyServices;
  const selectedTemplate = templateShopId
    ? shops.find((s) => Number(s.id) === Number(templateShopId)) ?? null
    : null;

  const isValid =
    name !== "" &&
    slug !== "" &&
    slug.length <= 50 &&
    !duplicate &&
    templateSelectionValid;

  const pickLogo = (file, dataUrl) => {
    setPendingLogo(file);
    setForm((current) => ({ ...current, logo_data_url: dataUrl }));
  };

  const submit = () => {
    if (!isValid || isSubmitting) return;
    const payload = {
      name,
      slug,
      ...profileBody(form),
      ...(templateShopId
        ? {
            template_shop_id: Number(templateShopId),
            copy_inventory: copyInventory,
            copy_services: copyServices,
            copy_stock: copyInventory && copyStock,
          }
        : {}),
    };
    onSubmit(payload, pendingLogo);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New Shop"
      accent="blue"
      size="2xl"
      variant="sheet"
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
            {isSubmitting ? "Creating…" : "Create Shop"}
          </button>
        </div>
      }
    >
      {errorMessage && (
        <div role="alert" className={`${alertClass} mb-4`}>
          {errorMessage}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div>
            <label className={labelClass} htmlFor="add-shop-name">
              Shop Name
            </label>
            <input
              id="add-shop-name"
              type="text"
              autoFocus
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Spincredible Cubao"
              className={inputClass}
            />
          </div>

          <div>
            <label className={labelClass} htmlFor="add-shop-slug">
              Slug
            </label>
            <input
              id="add-shop-slug"
              type="text"
              value={slug}
              onChange={(e) => {
                setSlugTouched(true);
                setForm({ ...form, slug: e.target.value });
              }}
              className={`${inputClass} font-mono`}
            />
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              The key this shop's data is filed under. This cannot be changed
              later — the name above can be edited any time.
            </p>
            {duplicate && (
              <p className={`${noticeClass} mt-2`}>
                A shop with the slug “{slug}” already exists. Edit that one
                instead.
              </p>
            )}
          </div>

          {shops.length > 0 && (
            <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40 p-3.5 space-y-3">
              <div>
                <label className={labelClass} htmlFor="add-shop-template">
                  Catalog Template (optional)
                </label>
                <select
                  id="add-shop-template"
                  value={templateShopId}
                  onChange={(e) => setTemplateShopId(e.target.value)}
                  disabled={isSubmitting}
                  className={inputClass}
                >
                  <option value="">Start empty (no template)</option>
                  {shops.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                      {s.is_active ? "" : " (Inactive)"}
                    </option>
                  ))}
                </select>
              </div>

              {templateShopId !== "" && (
                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={copyInventory}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setCopyInventory(checked);
                        if (!checked) setCopyStock(false);
                      }}
                      className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-sm font-medium text-gray-800 dark:text-gray-100">
                      Copy inventory items
                    </span>
                  </label>

                  {copyInventory && (
                    <label className="flex items-center gap-2.5 pl-6 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={copyStock}
                        onChange={(e) => setCopyStock(e.target.checked)}
                        className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className="text-xs text-gray-700 dark:text-gray-300">
                        Copy current stock counts (otherwise start at 0)
                      </span>
                    </label>
                  )}

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={copyServices}
                      onChange={(e) => setCopyServices(e.target.checked)}
                      className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-sm font-medium text-gray-800 dark:text-gray-100">
                      Copy services &amp; commission links
                    </span>
                  </label>

                  {!templateSelectionValid && (
                    <p role="alert" className={noticeClass}>
                      Select at least Inventory or Services to copy, or choose
                      Start empty.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Requirement 2.6. The payment-method seed in initDB.js fires once
              ever and its rows belong to Shop 1, so createShop seeds this shop's
              own pair in the same transaction. */}
          <p className={noticeClass}>
            {selectedTemplate && templateSelectionValid
              ? `A new shop starts with Cash and GCash as its payment methods, and copies ${
                  copyInventory && copyServices
                    ? "inventory and services"
                    : copyInventory
                      ? "inventory"
                      : "services"
                } from “${selectedTemplate.name}”.`
              : "A new shop starts with Cash and GCash as its payment methods, and an empty inventory and service list."}
          </p>

          <ShopProfileFields
            form={form}
            onChange={setForm}
            onPickLogo={pickLogo}
            idPrefix="add-shop"
            disabled={isSubmitting}
          />
        </form>

        <ReceiptPreview
          shop={profilePreview(form, name || "Your shop")}
          className="lg:sticky lg:top-0"
        />
      </div>
    </Modal>
  );
};

export default AddShopModal;
