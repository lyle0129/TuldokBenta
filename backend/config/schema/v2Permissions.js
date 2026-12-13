import { sql } from "../db.js";

/**
 * Additive, idempotent DDL for v2 granular manager permissions (ADR-003)
 * and the manager-worker link column needed by Chunk 06 (ADR-004).
 */
export async function initV2Permissions() {
  await sql`
    CREATE TABLE IF NOT EXISTS user_permissions (
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      permission VARCHAR(60) NOT NULL,
      granted BOOLEAN NOT NULL DEFAULT TRUE,
      granted_by INT NULL REFERENCES users(id),
      granted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, permission)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_user_permissions_user
      ON user_permissions (user_id)
  `;

  // Added here so Chunk 06 (workers.manage) can store manager_id immediately.
  await sql`
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS manager_id INT NULL REFERENCES users(id)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_users_manager
      ON users (manager_id)
      WHERE manager_id IS NOT NULL
  `;
}
