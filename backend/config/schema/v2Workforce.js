import { sql } from "../db.js";

/**
 * Phase 5 (Chunk 15): Workforce scheduling, attendance, and pay profile schema (ADR-004).
 * Strictly additive and idempotent across repeated boots (ADR-001).
 */
export async function initV2Workforce() {
  // Optional explicit manager assignment for workers in multi-manager shops.
  await sql`
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS manager_id INT NULL REFERENCES users(id)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_users_manager_id
      ON users (manager_id)
      WHERE manager_id IS NOT NULL
  `;

  // Per-service fold credit for worker fold commissions (0 = not applicable).
  await sql`
    ALTER TABLE services
      ADD COLUMN IF NOT EXISTS fold_count INT NOT NULL DEFAULT 0
  `;

  // 1. Per-worker, per-shop compensation rates
  await sql`
    CREATE TABLE IF NOT EXISTS worker_pay_profiles (
      id SERIAL PRIMARY KEY,
      shop_id INT NOT NULL REFERENCES shops(id),
      user_id INT NOT NULL REFERENCES users(id),
      daily_rate DECIMAL(10,2) NOT NULL DEFAULT 0,
      ot_hourly_rate DECIMAL(10,2) NOT NULL DEFAULT 0,
      fold_rate DECIMAL(10,2) NOT NULL DEFAULT 0,
      standard_shift_hours DECIMAL(4,2) NOT NULL DEFAULT 8.00,
      half_day_threshold_hours DECIMAL(4,2) NOT NULL DEFAULT 4.00,
      updated_by INT NULL REFERENCES users(id),
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (shop_id, user_id)
    )
  `;

  // 2. Monthly duty schedule (roster)
  await sql`
    CREATE TABLE IF NOT EXISTS duty_schedules (
      id SERIAL PRIMARY KEY,
      shop_id INT NOT NULL REFERENCES shops(id),
      user_id INT NOT NULL REFERENCES users(id),
      duty_date DATE NOT NULL,
      shift_label VARCHAR(50) NOT NULL DEFAULT 'Full Day',
      start_time TIME NULL,
      end_time TIME NULL,
      notes TEXT NULL,
      created_by INT NULL REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (shop_id, user_id, duty_date)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_duty_schedules_shop_date
      ON duty_schedules (shop_id, duty_date)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_duty_schedules_user_date
      ON duty_schedules (user_id, duty_date)
  `;

  // 3. Flexible Time In / Time Out & Daily Attendance
  await sql`
    CREATE TABLE IF NOT EXISTS attendance_logs (
      id SERIAL PRIMARY KEY,
      shop_id INT NOT NULL REFERENCES shops(id),
      user_id INT NOT NULL REFERENCES users(id),
      work_date DATE NOT NULL,
      time_in TIMESTAMP NULL,
      time_out TIMESTAMP NULL,
      break_minutes INT NOT NULL DEFAULT 0,
      day_fraction DECIMAL(3,2) NOT NULL DEFAULT 1.00,
      ot_hours DECIMAL(5,2) NOT NULL DEFAULT 0.00,
      fold_share_override DECIMAL(8,2) NULL,
      source VARCHAR(20) NOT NULL DEFAULT 'worker'
        CHECK (source IN ('worker', 'manager')),
      notes TEXT NULL,
      edited_by INT NULL REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deleted_at TIMESTAMP NULL,
      deleted_by INT NULL REFERENCES users(id),
      delete_reason VARCHAR(255) NULL
    )
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS attendance_shop_user_date_active_unique
      ON attendance_logs (shop_id, user_id, work_date)
      WHERE deleted_at IS NULL
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_attendance_shop_date
      ON attendance_logs (shop_id, work_date)
      WHERE deleted_at IS NULL
  `;

  // 4. Per-account Shop Time Clock allowlist (which workers a kiosk worker account may clock in)
  await sql`
    CREATE TABLE IF NOT EXISTS kiosk_clock_in_workers (
      kiosk_user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      worker_user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assigned_by INT NULL REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (kiosk_user_id, worker_user_id),
      CHECK (kiosk_user_id <> worker_user_id)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_kiosk_clock_in_worker
      ON kiosk_clock_in_workers (worker_user_id)
  `;
}
