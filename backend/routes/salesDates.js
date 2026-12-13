import { Router } from "express";
import { correctShopSaleDates } from "../controllers/salesDatesController.js";
import { requirePermission } from "../middleware/auth.js";
import { PERMISSIONS } from "../utils/permissions.js";

const router = Router();

router.patch(
  "/:table/:id/dates",
  requirePermission(PERMISSIONS.SALES_CORRECT_DATES),
  correctShopSaleDates
);

export default router;
