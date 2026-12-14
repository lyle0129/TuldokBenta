import { sql } from "../db.js";

/**
 * Phase 6 (Chunk 18): Arbitrary-period payslips and payroll adjustments schema (ADR-004).
 * Must execute strictly after `initV2Expenses()` and `initV2Workforce()` because
 * `linked_expense_id` references `expenses(id)`.
 * Strictly additive and idempotent across repeated boots (ADR-001).
 */
export async function initV2Payroll() {
  // 4. Arbitrary-period Payslips
  await sql`
    CREATE TABLE IF NOT EXISTS payslips (
      id SERIAL PRIMARY KEY,
      shop_id INT NOT NULL REFERENCES shops(id),
      user_id INT NOT NULL REFERENCES users(id),
      period_start DATE NOT NULL,
      period_end DATE NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'finalized', 'paid')),
      daily_rate_snapshot DECIMAL(10,2) NOT NULL,
      ot_hourly_rate_snapshot DECIMAL(10,2) NOT NULL,
      fold_rate_snapshot DECIMAL(10,2) NOT NULL,
      total_days DECIMAL(6,2) NOT NULL DEFAULT 0,
      basic_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
      total_ot_hours DECIMAL(6,2) NOT NULL DEFAULT 0,
      ot_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
      total_folds DECIMAL(8,2) NOT NULL DEFAULT 0,
      fold_commission DECIMAL(12,2) NOT NULL DEFAULT 0,
      gross_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
      total_additions DECIMAL(12,2) NOT NULL DEFAULT 0,
      total_deductions DECIMAL(12,2) NOT NULL DEFAULT 0,
      net_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
      daily_breakdown JSONB NOT NULL DEFAULT '[]',
      linked_expense_id INT NULL REFERENCES expenses(id),
      paid_at TIMESTAMP NULL,
      notes TEXT NULL,
      created_by INT NULL REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deleted_at TIMESTAMP NULL,
      deleted_by INT NULL REFERENCES users(id),
      delete_reason VARCHAR(255) NULL,
      CHECK (period_end >= period_start)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_payslips_shop_period
      ON payslips (shop_id, period_end DESC)
      WHERE deleted_at IS NULL
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_payslips_user_period
      ON payslips (user_id, period_end DESC)
      WHERE deleted_at IS NULL
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_payslips_linked_expense_unique
      ON payslips (linked_expense_id)
      WHERE linked_expense_id IS NOT NULL AND deleted_at IS NULL
  `;

  // 5. Cash Advances, Shortages, Bonuses & Deductions
  await sql`
    CREATE TABLE IF NOT EXISTS payroll_adjustments (
      id SERIAL PRIMARY KEY,
      shop_id INT NOT NULL REFERENCES shops(id),
      user_id INT NOT NULL REFERENCES users(id),
      adjustment_date DATE NOT NULL,
      type VARCHAR(25) NOT NULL
        CHECK (type IN ('cash_advance', 'shortage', 'bonus', 'other_deduction')),
      amount DECIMAL(10,2) NOT NULL CHECK (amount > 0),
      notes TEXT NULL,
      payslip_id INT NULL REFERENCES payslips(id),
      linked_expense_id INT NULL REFERENCES expenses(id),
      created_by INT NULL REFERENCES users(id),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      deleted_at TIMESTAMP NULL,
      deleted_by INT NULL REFERENCES users(id),
      delete_reason VARCHAR(255) NULL
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_payroll_adj_shop_user_unsettled
      ON payroll_adjustments (shop_id, user_id, adjustment_date)
      WHERE payslip_id IS NULL AND deleted_at IS NULL
  `;
}
