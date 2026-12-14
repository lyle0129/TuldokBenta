import express from "express";
import { requirePermission } from "../middleware/auth.js";
import { PERMISSIONS } from "../utils/permissions.js";
import {
  getExpenseCategories,
  createExpenseCategory,
  seedExpenseCategories,
  reorderExpenseCategories,
  updateExpenseCategory,
  deleteExpenseCategory,
} from "../controllers/expenseCategoriesController.js";

const router = express.Router();

router.get(
  "/",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE, PERMISSIONS.REPORTS_PNL),
  getExpenseCategories
);
router.post(
  "/",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  createExpenseCategory
);
router.post(
  "/seed",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  seedExpenseCategories
);
// Mounted BEFORE /:id so "reorder" is never captured as an id param.
router.put(
  "/reorder",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  reorderExpenseCategories
);
router.put(
  "/:id",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  updateExpenseCategory
);
router.delete(
  "/:id",
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  deleteExpenseCategory
);

export default router;
