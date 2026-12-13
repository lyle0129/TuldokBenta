// controllers/adminSalesController.js
// Correcting the date a sale was encoded with. Super admin only.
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
// Why this handler is transactional while taking a sale is not: a missing audit
// row for a routine sale costs a line in a log. A missing audit row for a
// backdated sale removes the only evidence that history was rewritten, which is
// the entire reason this is restricted to super admins in the first place.

import { sql } from "../config/db.js";
import { auditQuery, ACTIONS } from "../utils/audit.js";
import { makeCorrectSaleDates } from "../utils/saleDateCorrection.js";

// PATCH /api/admin/sales/:table/:id/dates
export const correctSaleDates = makeCorrectSaleDates({
  db: sql,
  writeAudit: auditQuery,
  shopScoped: false,
  action: ACTIONS.sale.dateCorrected,
});
