import { Router } from "express";
import {
  getClosedSales,
  updateClosedSale,
  deleteClosedSale,
} from "../controllers/closedSalesController.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();

// Workers keep read and edit access on closed sales; soft-deleting a paid
// sale (with optional inventory restocking) is restricted to manager+.
router.get("/", getClosedSales);
router.put("/:id", updateClosedSale);
router.delete("/:id", requireRole("manager", "super_admin"), deleteClosedSale);

export default router;
