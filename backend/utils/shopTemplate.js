// utils/shopTemplate.js
// Pure validator for optional catalog cloning when creating a new shop.

const parseStrictPositiveInt = (raw) => {
  if (raw === null || raw === undefined || typeof raw === "boolean" || typeof raw === "object") {
    return null;
  }
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Parses optional template cloning options from `POST /api/admin/shops`.
 * Returns `{ templateShopId, copyInventory, copyServices, copyStock, error }`.
 */
export function parseShopTemplateOptions(body = {}) {
  const rawTemplateId = body?.template_shop_id;
  if (
    rawTemplateId === undefined ||
    rawTemplateId === null ||
    rawTemplateId === ""
  ) {
    return {
      templateShopId: null,
      copyInventory: false,
      copyServices: false,
      copyStock: false,
      error: null,
    };
  }

  const templateShopId = parseStrictPositiveInt(rawTemplateId);
  if (!templateShopId) {
    return { error: "template_shop_id must be a valid positive integer" };
  }

  if (body.copy_inventory !== undefined && typeof body.copy_inventory !== "boolean") {
    return { error: "copy_inventory must be a boolean" };
  }
  if (body.copy_services !== undefined && typeof body.copy_services !== "boolean") {
    return { error: "copy_services must be a boolean" };
  }
  if (body.copy_stock !== undefined && typeof body.copy_stock !== "boolean") {
    return { error: "copy_stock must be a boolean" };
  }

  const copyInventory = body.copy_inventory ?? true;
  const copyServices = body.copy_services ?? true;
  const copyStock = copyInventory && (body.copy_stock ?? false);

  if (!copyInventory && !copyServices) {
    return {
      error: "Select at least inventory or services to copy from the template shop",
    };
  }

  return {
    templateShopId,
    copyInventory,
    copyServices,
    copyStock,
    error: null,
  };
}
