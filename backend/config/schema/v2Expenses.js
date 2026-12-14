import { sql } from "../db.js";

/**
 * Phase 4 (Chunk 10): Universal expense categories and ledger schema (ADR-007).
 * Strictly additive and idempotent across repeated boots (ADR-001).
 */
export async function initV2Expenses() {
  // Per-shop customizable expense categories (mirrors payment_methods design)
  await sql`
    CREATE TABLE IF NOT EXISTS expense_categories (
      id SERIAL PRIMARY KEY,
      shop_id INT NOT NULL REFERENCES shops(id),
      code VARCHAR(60) NOT NULL,
      name VARCHAR(100) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deleted_at TIMESTAMP NULL,
      deleted_by INT NULL REFERENCES users(id),
      delete_reason VARCHAR(255) NULL
    )
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS expense_categories_shop_code_active_unique
      ON expense_categories (shop_id, code)
      WHERE deleted_at IS NULL
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_expense_categories_shop_deleted
      ON expense_categories (shop_id, deleted_at DESC)
      WHERE deleted_at IS NOT NULL
  `;

  // Universal expense ledger
  await sql`
    CREATE TABLE IF NOT EXISTS expenses (
      id SERIAL PRIMARY KEY,
      shop_id INT NOT NULL REFERENCES shops(id),
      expense_date DATE NOT NULL,
      recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      category_id INT NULL REFERENCES expense_categories(id),
      -- Denormalized label snapshot: renaming or soft-deleting a category
      -- never breaks historical P&L reports.
      category_name VARCHAR(100) NOT NULL,
      amount DECIMAL(12,2) NOT NULL,
      notes TEXT NULL,
      is_adjustment BOOLEAN NOT NULL DEFAULT FALSE,
      source VARCHAR(20) NOT NULL DEFAULT 'manual'
        CHECK (source IN ('manual', 'csv_import', 'payroll')),
      import_hash VARCHAR(64) NULL,
      created_by INT NULL REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deleted_at TIMESTAMP NULL,
      deleted_by INT NULL REFERENCES users(id),
      delete_reason VARCHAR(255) NULL
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_expenses_shop_date
      ON expenses (shop_id, expense_date DESC)
      WHERE deleted_at IS NULL
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_expenses_shop_category_date
      ON expenses (shop_id, category_id, expense_date DESC)
      WHERE deleted_at IS NULL
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_expenses_shop_deleted
      ON expenses (shop_id, deleted_at DESC)
      WHERE deleted_at IS NOT NULL
  `;

  // Duplicate CSV import guard (scoped per shop, active rows only)
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS expenses_shop_import_hash_active_unique
      ON expenses (shop_id, import_hash)
      WHERE import_hash IS NOT NULL AND deleted_at IS NULL
  `;
}
