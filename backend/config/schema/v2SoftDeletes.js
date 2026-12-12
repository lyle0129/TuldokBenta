import { sql } from "../db.js";

const SOFT_DELETE_TABLES = [
  "open_sales",
  "closed_sales",
  "inventory",
  "services",
  "payment_methods",
];

const PARTIAL_UNIQUE_SWAPS = [
  {
    table: "inventory",
    column: "item_name",
    legacyGlobalConstraint: "inventory_item_name_key",
    oldConstraint: "inventory_shop_item_unique",
    newIndex: "inventory_shop_item_active_unique",
  },
  {
    table: "services",
    column: "service_name",
    legacyGlobalConstraint: "services_service_name_key",
    oldConstraint: "services_shop_name_unique",
    newIndex: "services_shop_name_active_unique",
  },
  {
    table: "payment_methods",
    column: "code",
    legacyGlobalConstraint: "payment_methods_code_key",
    oldConstraint: "payment_methods_shop_code_unique",
    newIndex: "payment_methods_shop_code_active_unique",
  },
  {
    table: "open_sales",
    column: "invoice_number",
    legacyGlobalConstraint: "open_sales_invoice_number_key",
    oldConstraint: "open_sales_shop_invoice_unique",
    newIndex: "open_sales_shop_invoice_active_unique",
  },
  {
    table: "closed_sales",
    column: "invoice_number",
    legacyGlobalConstraint: "closed_sales_invoice_number_key",
    oldConstraint: "closed_sales_shop_invoice_unique",
    newIndex: "closed_sales_shop_invoice_active_unique",
  },
];

/**
 * Additive, idempotent DDL for v2 soft deletes, trash indexes, partial unique
 * index swaps, and shop timezone support (ADR-001 & ADR-002).
 */
export async function initV2SoftDeletes() {
  // Shared prerequisite for calendar-day queries (ADR-001 Rule #7).
  await sql`
    ALTER TABLE shops
      ADD COLUMN IF NOT EXISTS timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Manila'
  `;

  for (const table of SOFT_DELETE_TABLES) {
    await sql`
      ALTER TABLE ${sql.unsafe(table)}
        ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP NULL
    `;
    await sql`
      ALTER TABLE ${sql.unsafe(table)}
        ADD COLUMN IF NOT EXISTS deleted_by INT NULL REFERENCES users(id)
    `;
    await sql`
      ALTER TABLE ${sql.unsafe(table)}
        ADD COLUMN IF NOT EXISTS delete_reason VARCHAR(255) NULL
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS ${sql.unsafe(`idx_${table}_shop_deleted`)}
        ON ${sql.unsafe(table)} (shop_id, deleted_at DESC)
        WHERE deleted_at IS NOT NULL
    `;
  }

  await sql`
    ALTER TABLE closed_sales
      ADD COLUMN IF NOT EXISTS restocked_on_delete BOOLEAN NOT NULL DEFAULT FALSE
  `;

  // ADR-001 Rule #3: create replacement partial unique index FIRST, then drop
  // any legacy global or composite constraints so uniqueness is enforced without a gap.
  for (const {
    table,
    column,
    legacyGlobalConstraint,
    oldConstraint,
    newIndex,
  } of PARTIAL_UNIQUE_SWAPS) {
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS ${sql.unsafe(newIndex)}
        ON ${sql.unsafe(table)} (shop_id, ${sql.unsafe(column)})
        WHERE deleted_at IS NULL
    `;
    await sql`
      ALTER TABLE ${sql.unsafe(table)}
        DROP CONSTRAINT IF EXISTS ${sql.unsafe(legacyGlobalConstraint)}
    `;
    await sql`
      ALTER TABLE ${sql.unsafe(table)}
        DROP CONSTRAINT IF EXISTS ${sql.unsafe(oldConstraint)}
    `;
  }
}
