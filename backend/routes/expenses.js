import express from "express";
import { requirePermission } from "../middleware/auth.js";
import { PERMISSIONS } from "../utils/permissions.js";
import {
  getExpenses,
  createExpense,
  updateExpense,
  deleteExpense,
  checkExpenseImportHashes,
  importExpenses,
} from "../controllers/expensesController.js";

const router = express.Router();

router.get(
  "/",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE, PERMISSIONS.REPORTS_PNL),
  getExpenses
);
router.post(
  "/",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  createExpense
);
router.post(
  "/import/check",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  checkExpenseImportHashes
);
router.post(
  "/import",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  importExpenses
);
router.put(
  "/:id",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  updateExpense
);
router.delete(
  "/:id",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  deleteExpense
);

export default router;
