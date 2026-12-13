// controllers/salesDatesController.js
// Shop-scoped sale date correction for delegated managers (sales.correct_dates)
// and super admins. Mounted behind requireAuth + resolveShop.

import { sql } from "../config/db.js";
import { auditQuery, ACTIONS } from "../utils/audit.js";
import { makeCorrectSaleDates } from "../utils/saleDateCorrection.js";

// PATCH /api/sales/:table/:id/dates
export const correctShopSaleDates = makeCorrectSaleDates({
  db: sql,
  writeAudit: auditQuery,
  shopScoped: true,
  action: ACTIONS.sale.dateCorrected,
});
