import { sql } from "../db.js";

/**
 * Per-shop and per-item configurable low-stock alert engine schema.
 * Strictly additive and idempotent on repeated boots with zero row loss (ADR-001).
 */
export async function initV2LowStock() {
  await sql`
    ALTER TABLE shops
      ADD COLUMN IF NOT EXISTS low_stock_config JSONB NOT NULL
      DEFAULT '{"enabled":true,"default_threshold":5,"reminder_interval_hours":5,"include_out_of_stock":true,"notify_roles":["super_admin","manager","worker"],"smart_new_items":true}'::jsonb
  `;

  await sql`
    ALTER TABLE inventory
      ADD COLUMN IF NOT EXISTS low_stock_notify BOOLEAN NOT NULL DEFAULT TRUE
  `;

  await sql`
    ALTER TABLE inventory
      ADD COLUMN IF NOT EXISTS low_stock_threshold INT NULL
  `;

  await sql`
    DO $$ BEGIN
      ALTER TABLE inventory
        ADD CONSTRAINT inventory_low_stock_threshold_non_negative
        CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0) NOT VALID;
    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  `;
}
