import { sql } from "../db.js";

/**
 * ADR-006 (Chunk 09): Per-shop offline mode configuration stored on `shops`.
 *
 * Strictly additive and idempotent on repeated boots with zero row loss.
 */
export async function initV2OfflineConfig() {
  await sql`
    ALTER TABLE shops
      ADD COLUMN IF NOT EXISTS offline_config JSONB NOT NULL
      DEFAULT '{"enabled":true,"invoice_prefix_override":null,"excluded_item_ids":[],"excluded_service_ids":[],"pinned_item_ids":[],"pinned_service_ids":[]}'::jsonb
  `;
}
