// controllers/adminShopsController.js
// Creating and editing shops. Super admin only.
//
// ── The scoping exception, stated once per admin controller ──
// Every other controller in this codebase derives its scope from req.shopId and
// never from the request; that rule is the whole of ticket 04. The /api/admin
// controllers are the documented exception: they take the subject as an ordinary
// path or body parameter and mount no resolveShop, because a super admin acting
// across shops is the entire point of the surface.
//
// That is safe only because of the guard above it — routes/admin.js applies
// requireAuth and requireRole("super_admin") at the ROUTER level, and a super
// admin already reaches every shop. The parameter selects among things the caller
// may already touch; it widens nobody's access.
//
// If a route is ever added under /api/admin that a *manager* can reach, this
// reasoning collapses. Do not add one. Manager-scoped shop settings belong on a
// shop-scoped route with resolveShop — ticket 09 puts them there.
// ─────────────────────────────────────────────────────────────
//
// There is no delete route, and there must not be one: sales, inventory,
// services, payment methods and audit rows all reference shops(id).
// Deactivation is the removal path.

import { sql } from "../config/db.js";
import { auditQuery, diff, ACTIONS } from "../utils/audit.js";
import { shopColumns } from "../utils/shopLogo.js";
import {
  UNIQUE_VIOLATION,
  pgCode,
  EDITABLE,
  text,
  readProfile,
  mergeProfile,
  prefixWarning,
  normalizeOfflineConfig,
} from "../utils/shopProfile.js";
import { normalizeLowStockConfig } from "../utils/lowStockConfig.js";
import { parseShopTemplateOptions } from "../utils/shopTemplate.js";

/**
 * The stable key a shop is filed under, normalised the same way
 * paymentMethodsController normalises a method code — and for the same reason.
 * A display name that doubles as a key splits your data the moment somebody
 * renames it, so `slug` is derived once and then frozen.
 */
const slugify = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// GET /api/admin/shops
export const listShops = async (req, res) => {
  try {
    // Inactive shops included on purpose: this is the screen you reactivate one
    // from, and a shop missing from the only list that shows shops is a support
    // call rather than a feature.
    //
    // An explicit column list rather than the SELECT * this used to be. Ticket
    // 09 put the logo's bytes in this table, and a console listing ten shops
    // would otherwise drag five megabytes of image through the driver to render
    // ten cards. `has_logo` is what the list actually needs; the image itself is
    // fetched one shop at a time from /shops/:id/logo.
    const shops = await sql`
      SELECT ${shopColumns} FROM shops ORDER BY is_active DESC, name ASC
    `;
    res.status(200).json(shops);
  } catch (error) {
    console.error("Error listing shops", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

// POST /api/admin/shops
export const makeCreateShop = (db = sql, writeAudit = auditQuery) => async (req, res) => {
  try {
    const body = req.body ?? {};

    const name = text(body.name);
    if (!name) return res.status(400).json({ message: "Shop name is required" });

    // Derived from the name when it is not given, so the common case is one
    // field. Frozen from here on — see updateShop.
    const slug = slugify(body.slug || name);
    if (!slug) {
      return res.status(400).json({ message: "Slug must contain at least one letter or number" });
    }
    if (slug.length > 50) {
      return res.status(400).json({ message: "Slug must be 50 characters or fewer" });
    }

    const { error, profile } = readProfile(body);
    if (error) return res.status(400).json({ message: error });

    const templateOpts = parseShopTemplateOptions(body);
    if (templateOpts.error) {
      return res.status(400).json({ message: templateOpts.error });
    }
    const { templateShopId, copyInventory, copyServices, copyStock } = templateOpts;

    let templateShop = null;
    if (templateShopId) {
      const [found] = await db`
        SELECT id, name, slug FROM shops WHERE id = ${templateShopId}
      `;
      if (!found) {
        return res.status(404).json({ message: "Template shop not found" });
      }
      templateShop = found;
    }

    // The id is reserved before anything is written so the shop row, seeded
    // defaults, optional catalog clones, and audit row commit atomically.
    const [{ id }] = await db`
      SELECT nextval(pg_get_serial_sequence('shops', 'id'))::int AS id
    `;

    const created = {
      id,
      name,
      slug,
      address_line: profile.address_line,
      contact_number: profile.contact_number,
      logo_url: profile.logo_url,
      receipt_footer: profile.receipt_footer ?? "Thank you for your purchase!",
      receipt_paper_width_mm: profile.receipt_paper_width_mm ?? 58,
      invoice_prefix: profile.invoice_prefix ?? "INV-",
      offline_config: profile.offline_config ?? normalizeOfflineConfig(null),
      low_stock_config: profile.low_stock_config ?? normalizeLowStockConfig(null),
    };

    const txStatements = [
      db`
        INSERT INTO shops (
          id, name, slug, address_line, contact_number, logo_url,
          receipt_footer, receipt_paper_width_mm, invoice_prefix,
          offline_config, low_stock_config
        ) VALUES (
          ${created.id}, ${created.name}, ${created.slug}, ${created.address_line},
          ${created.contact_number}, ${created.logo_url}, ${created.receipt_footer},
          ${created.receipt_paper_width_mm}, ${created.invoice_prefix},
          ${JSON.stringify(created.offline_config)}::jsonb,
          ${JSON.stringify(created.low_stock_config)}::jsonb
        )
        RETURNING ${shopColumns}
      `,
      db`
        INSERT INTO payment_methods (shop_id, code, label, icon, sort_order)
        VALUES (${id}, 'cash', 'Cash', 'banknote', 1),
               (${id}, 'gcash', 'GCash', 'smartphone', 2)
      `,
    ];

    if (templateShopId && (copyServices || copyInventory)) {
      txStatements.push(db`
        INSERT INTO commission_types (
          shop_id, code, name, unit_label, default_rate, split_mode, calc_mode, is_active, sort_order
        )
        SELECT
          ${id}, code, name, unit_label, default_rate, split_mode, calc_mode, is_active, sort_order
        FROM commission_types
        WHERE shop_id = ${templateShopId}
          AND deleted_at IS NULL
        ORDER BY sort_order ASC, id ASC
      `);
      txStatements.push(db`
        INSERT INTO commission_types (
          shop_id, code, name, unit_label, default_rate, split_mode, calc_mode, is_active, sort_order
        )
        SELECT ${id}, 'fold', 'Fold', 'fold', 0, 'even_on_duty', 'per_unit_rate', TRUE, 1
        WHERE NOT EXISTS (
          SELECT 1 FROM commission_types WHERE shop_id = ${id} AND code = 'fold' AND deleted_at IS NULL
        )
      `);
      txStatements.push(db`
        INSERT INTO commission_types (
          shop_id, code, name, unit_label, default_rate, split_mode, calc_mode, is_active, sort_order
        )
        SELECT ${id}, 'item_sales', 'Item Sales', 'item', 0, 'even_on_duty', 'fixed_amount', TRUE, 2
        WHERE NOT EXISTS (
          SELECT 1 FROM commission_types WHERE shop_id = ${id} AND code = 'item_sales' AND deleted_at IS NULL
        )
      `);
    } else {
      txStatements.push(db`
        INSERT INTO commission_types (
          shop_id, code, name, unit_label, default_rate, split_mode, calc_mode, is_active, sort_order
        )
        VALUES
          (${id}, 'fold', 'Fold', 'fold', 0, 'even_on_duty', 'per_unit_rate', TRUE, 1),
          (${id}, 'item_sales', 'Item Sales', 'item', 0, 'even_on_duty', 'fixed_amount', TRUE, 2)
      `);
    }

    let inventoryIdx = null;
    if (templateShopId && copyInventory) {
      inventoryIdx = txStatements.length;
      txStatements.push(db`
        INSERT INTO inventory (
          shop_id, item_name, price, stock, item_classification,
          sort_order, commission_enabled, commission_amount,
          low_stock_notify, low_stock_threshold
        )
        SELECT
          ${id}, item_name, price,
          CASE WHEN ${copyStock}::boolean THEN stock ELSE 0 END,
          item_classification, sort_order,
          commission_enabled, commission_amount,
          low_stock_notify, low_stock_threshold
        FROM inventory
        WHERE shop_id = ${templateShopId}
          AND deleted_at IS NULL
        ORDER BY sort_order NULLS LAST, id ASC
        RETURNING id
      `);
    }

    let servicesIdx = null;
    if (templateShopId && copyServices) {
      servicesIdx = txStatements.length;
      txStatements.push(db`
        INSERT INTO services (
          shop_id, service_name, price, freebies, fold_count, sort_order
        )
        SELECT
          ${id}, service_name, price, freebies, fold_count, sort_order
        FROM services
        WHERE shop_id = ${templateShopId}
          AND deleted_at IS NULL
        ORDER BY sort_order NULLS LAST, id ASC
        RETURNING id
      `);
      txStatements.push(db`
        INSERT INTO service_commissions (
          shop_id, service_id, commission_type_id, units_per_qty, is_enabled
        )
        SELECT
          ${id}, s_new.id, ct_new.id, sc_src.units_per_qty, sc_src.is_enabled
        FROM service_commissions sc_src
        JOIN services s_src
          ON s_src.id = sc_src.service_id AND s_src.deleted_at IS NULL
        JOIN services s_new
          ON s_new.shop_id = ${id} AND s_new.service_name = s_src.service_name AND s_new.deleted_at IS NULL
        JOIN commission_types ct_src
          ON ct_src.id = sc_src.commission_type_id AND ct_src.deleted_at IS NULL
        JOIN commission_types ct_new
          ON ct_new.shop_id = ${id} AND ct_new.code = ct_src.code AND ct_new.deleted_at IS NULL
        WHERE sc_src.shop_id = ${templateShopId}
        ON CONFLICT (service_id, commission_type_id) DO NOTHING
      `);
    }

    txStatements.push(
      writeAudit(req, {
        action: ACTIONS.shop.create,
        shop_id: id,
        entity_type: "shop",
        entity_id: id,
        entity_label: created.slug,
        changes: {
          after: created,
          ...(templateShop
            ? {
                template: {
                  shop_id: Number(templateShop.id),
                  slug: templateShop.slug,
                  copy_inventory: copyInventory,
                  copy_services: copyServices,
                  copy_stock: copyStock,
                },
              }
            : {}),
        },
      })
    );

    const txResults = await db.transaction(txStatements);
    const shopRow = txResults[0][0];

    const payload = templateShop
      ? {
          ...shopRow,
          cloned_from: {
            shop_id: Number(templateShop.id),
            name: templateShop.name,
            inventory_count:
              inventoryIdx !== null ? (txResults[inventoryIdx]?.length ?? 0) : 0,
            services_count:
              servicesIdx !== null ? (txResults[servicesIdx]?.length ?? 0) : 0,
          },
        }
      : shopRow;

    res.status(201).json(payload);
  } catch (error) {
    if (pgCode(error) === UNIQUE_VIOLATION) {
      return res.status(409).json({ message: "That shop slug is already taken" });
    }
    console.error("Error creating shop", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

export const createShop = makeCreateShop(sql, auditQuery);

// PUT /api/admin/shops/:id
export const updateShop = async (req, res) => {
  try {
    const id = Number(req.params.id);
    const body = req.body ?? {};

    const [before] = await sql`SELECT ${shopColumns} FROM shops WHERE id = ${id}`;
    if (!before) return res.status(404).json({ message: "Shop not found" });

    // Immutable, and refused rather than silently ignored. Every row in five
    // tables is filed under this shop, and a caller who believes they renamed
    // the key needs to be told they did not.
    if (body.slug !== undefined && slugify(body.slug) !== before.slug) {
      return res.status(400).json({ message: "A shop's slug cannot be changed" });
    }

    const name = body.name === undefined ? before.name : text(body.name);
    if (!name) return res.status(400).json({ message: "Shop name is required" });

    const { error, profile } = readProfile(body);
    if (error) return res.status(400).json({ message: error });

    const next = mergeProfile(before, body, profile, name);

    const [rows] = await sql.transaction([
      sql`
        UPDATE shops
           SET name = ${next.name},
               address_line = ${next.address_line},
               contact_number = ${next.contact_number},
               logo_url = ${next.logo_url},
               receipt_footer = ${next.receipt_footer},
               receipt_paper_width_mm = ${next.receipt_paper_width_mm},
               invoice_prefix = ${next.invoice_prefix},
               offline_config = ${JSON.stringify(next.offline_config)}::jsonb,
               low_stock_config = ${JSON.stringify(next.low_stock_config)}::jsonb
         WHERE id = ${id}
         RETURNING ${shopColumns}
      `,
      auditQuery(req, {
        action: ACTIONS.shop.update,
        shop_id: id,
        entity_type: "shop",
        entity_id: id,
        entity_label: before.slug,
        changes: diff(before, next, EDITABLE),
      }),
    ]);

    const updated = rows[0];
    const warning = await prefixWarning(id, before, next);

    res.status(200).json(warning ? { ...updated, warning } : updated);
  } catch (error) {
    if (pgCode(error) === UNIQUE_VIOLATION) {
      return res.status(409).json({ message: "That shop slug is already taken" });
    }
    console.error("Error updating shop", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};

/**
 * POST /api/admin/shops/:id/deactivate | /reactivate
 *
 * A factory rather than two handlers: the pair differ by one boolean and one
 * action string, and writing them separately is how the second one ends up
 * missing its audit row.
 */
export const setShopActive = (active) => async (req, res) => {
  try {
    const id = Number(req.params.id);

    const [before] = await sql`SELECT ${shopColumns} FROM shops WHERE id = ${id}`;
    if (!before) return res.status(404).json({ message: "Shop not found" });

    // Already in the requested state: answer with the row rather than writing a
    // second audit event that records nothing having changed.
    if (before.is_active === active) {
      return res.status(200).json(before);
    }

    const [rows] = await sql.transaction([
      sql`UPDATE shops SET is_active = ${active} WHERE id = ${id} RETURNING ${shopColumns}`,
      auditQuery(req, {
        action: active ? ACTIONS.shop.reactivate : ACTIONS.shop.deactivate,
        shop_id: id,
        entity_type: "shop",
        entity_id: id,
        entity_label: before.slug,
        changes: { before: { is_active: before.is_active }, after: { is_active: active } },
      }),
    ]);

    // A deactivated shop disappears from every user's picker, because both
    // branches of shopsForUser and resolveShop filter on is_active. Its rows are
    // untouched and come back the moment it is reactivated.
    res.status(200).json(rows[0]);
  } catch (error) {
    console.error("Error changing shop status", error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};
