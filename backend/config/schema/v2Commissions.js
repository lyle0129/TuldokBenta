import { sql } from "../db.js";

/**
 * Generic, per-shop, triggerable Commission Engine schema.
 * Runs strictly after `initV2Workforce()` and `initV2Payroll()`.
 * Strictly additive and idempotent across repeated boots (ADR-001).
 */
export async function initV2Commissions() {
  // 1. Per-shop registry of commission rules
  await sql`
    CREATE TABLE IF NOT EXISTS commission_types (
      id SERIAL PRIMARY KEY,
      shop_id INT NOT NULL REFERENCES shops(id),
      code VARCHAR(50) NOT NULL,
      name VARCHAR(100) NOT NULL,
      unit_label VARCHAR(40) NOT NULL DEFAULT 'unit',
      default_rate DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (default_rate >= 0),
      split_mode VARCHAR(30) NOT NULL DEFAULT 'even_on_duty'
        CHECK (split_mode IN ('even_on_duty', 'proportional_day_fraction', 'manual')),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INT NOT NULL DEFAULT 0,
      created_by INT NULL REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deleted_at TIMESTAMP NULL,
      deleted_by INT NULL REFERENCES users(id),
      delete_reason VARCHAR(255) NULL
    )
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS commission_types_shop_code_active_unique
      ON commission_types (shop_id, code)
      WHERE deleted_at IS NULL
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_commission_types_shop_active
      ON commission_types (shop_id, sort_order, id)
      WHERE deleted_at IS NULL
  `;

  // 2. Which services trigger which commissions
  await sql`
    CREATE TABLE IF NOT EXISTS service_commissions (
      id SERIAL PRIMARY KEY,
      shop_id INT NOT NULL REFERENCES shops(id),
      service_id INT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      commission_type_id INT NOT NULL REFERENCES commission_types(id) ON DELETE CASCADE,
      units_per_qty DECIMAL(8,2) NOT NULL DEFAULT 1 CHECK (units_per_qty > 0),
      is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (service_id, commission_type_id)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_service_commissions_shop
      ON service_commissions (shop_id, service_id)
  `;

  // 3. Per-worker rate override & eligibility toggle
  await sql`
    CREATE TABLE IF NOT EXISTS worker_commission_rates (
      id SERIAL PRIMARY KEY,
      shop_id INT NOT NULL REFERENCES shops(id),
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      commission_type_id INT NOT NULL REFERENCES commission_types(id) ON DELETE CASCADE,
      rate DECIMAL(10,2) NULL CHECK (rate IS NULL OR rate >= 0),
      is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      updated_by INT NULL REFERENCES users(id),
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (shop_id, user_id, commission_type_id)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_worker_commission_rates_shop_user
      ON worker_commission_rates (shop_id, user_id)
  `;

  // 4. Additive JSONB columns on attendance & payslips (legacy fold_* untouched)
  await sql`
    ALTER TABLE attendance_logs
      ADD COLUMN IF NOT EXISTS commission_overrides JSONB NOT NULL DEFAULT '{}'::jsonb
  `;

  await sql`
    ALTER TABLE payslips
      ADD COLUMN IF NOT EXISTS commission_rates_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb
  `;

  await sql`
    ALTER TABLE payslips
      ADD COLUMN IF NOT EXISTS commission_summary JSONB NOT NULL DEFAULT '[]'::jsonb
  `;

  await sql`
    ALTER TABLE payslips
      ADD COLUMN IF NOT EXISTS total_commission DECIMAL(12,2) NOT NULL DEFAULT 0
  `;

  // 4b. Per-item sales commission fields on inventory & calc_mode on commission_types
  await sql`
    ALTER TABLE inventory
      ADD COLUMN IF NOT EXISTS commission_enabled BOOLEAN NOT NULL DEFAULT FALSE
  `;

  await sql`
    ALTER TABLE inventory
      ADD COLUMN IF NOT EXISTS commission_amount DECIMAL(10,2) NOT NULL DEFAULT 0
  `;

  await sql`
    DO $$ BEGIN
      ALTER TABLE inventory
        ADD CONSTRAINT inventory_commission_amount_non_negative
        CHECK (commission_amount >= 0) NOT VALID;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `;

  await sql`
    ALTER TABLE commission_types
      ADD COLUMN IF NOT EXISTS calc_mode VARCHAR(20) NOT NULL DEFAULT 'per_unit_rate'
  `;

  await sql`
    DO $$ BEGIN
      ALTER TABLE commission_types
        ADD CONSTRAINT commission_types_calc_mode_check
        CHECK (calc_mode IN ('per_unit_rate', 'fixed_amount'));
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `;

  // 5. Idempotent backfill — seed 'fold' commission type per shop if missing
  await sql`
    INSERT INTO commission_types (
      shop_id, code, name, unit_label, default_rate, split_mode, calc_mode, is_active, sort_order
    )
    SELECT
      s.id, 'fold', 'Fold', 'fold', 0, 'even_on_duty', 'per_unit_rate', TRUE, 1
    FROM shops s
    WHERE NOT EXISTS (
      SELECT 1
      FROM commission_types ct
      WHERE ct.shop_id = s.id AND ct.code = 'fold'
    )
  `;

  // Seed 'item_sales' commission type per shop if missing
  await sql`
    INSERT INTO commission_types (
      shop_id, code, name, unit_label, default_rate, split_mode, calc_mode, is_active, sort_order
    )
    SELECT
      s.id, 'item_sales', 'Item Sales', '₱', 1, 'even_on_duty', 'fixed_amount', TRUE, 2
    FROM shops s
    WHERE NOT EXISTS (
      SELECT 1
      FROM commission_types ct
      WHERE ct.shop_id = s.id AND ct.code = 'item_sales'
    )
  `;

  await sql`
    UPDATE commission_types
    SET calc_mode = 'fixed_amount'
    WHERE code = 'item_sales'
      AND calc_mode <> 'fixed_amount'
  `;

  // Backfill existing services.fold_count > 0 into service_commissions
  await sql`
    INSERT INTO service_commissions (
      shop_id, service_id, commission_type_id, units_per_qty, is_enabled
    )
    SELECT
      sv.shop_id,
      sv.id,
      ct.id,
      sv.fold_count,
      TRUE
    FROM services sv
    JOIN commission_types ct
      ON ct.shop_id = sv.shop_id
      AND ct.code = 'fold'
      AND ct.deleted_at IS NULL
    WHERE sv.fold_count > 0
      AND sv.deleted_at IS NULL
    ON CONFLICT (service_id, commission_type_id) DO NOTHING
  `;

  // Backfill existing worker_pay_profiles.fold_rate > 0 into worker_commission_rates
  await sql`
    INSERT INTO worker_commission_rates (
      shop_id, user_id, commission_type_id, rate, is_enabled
    )
    SELECT
      wpp.shop_id,
      wpp.user_id,
      ct.id,
      wpp.fold_rate,
      TRUE
    FROM worker_pay_profiles wpp
    JOIN commission_types ct
      ON ct.shop_id = wpp.shop_id
      AND ct.code = 'fold'
      AND ct.deleted_at IS NULL
    WHERE wpp.fold_rate > 0
    ON CONFLICT (shop_id, user_id, commission_type_id) DO NOTHING
  `;

  // Backfill payslips.total_commission from legacy fold_commission
  await sql`
    UPDATE payslips
    SET total_commission = fold_commission
    WHERE total_commission = 0
      AND fold_commission > 0
  `;

  // Backfill payslips.commission_summary for legacy fold payslips
  await sql`
    UPDATE payslips
    SET commission_summary = jsonb_build_array(
      jsonb_build_object(
        'commission_type_id', NULL,
        'code', 'fold',
        'name', 'Fold',
        'unit_label', 'fold',
        'rate', fold_rate_snapshot,
        'total_units', total_folds,
        'total_amount', fold_commission
      )
    )
    WHERE commission_summary = '[]'::jsonb
      AND (fold_commission > 0 OR total_folds > 0)
  `;

  // Backfill payslips.commission_rates_snapshot for legacy fold payslips
  await sql`
    UPDATE payslips
    SET commission_rates_snapshot = jsonb_build_array(
      jsonb_build_object(
        'commission_type_id', NULL,
        'code', 'fold',
        'name', 'Fold',
        'unit_label', 'fold',
        'split_mode', 'even_on_duty',
        'rate', fold_rate_snapshot,
        'is_enabled', TRUE
      )
    )
    WHERE commission_rates_snapshot = '[]'::jsonb
      AND fold_rate_snapshot > 0
  `;
}
