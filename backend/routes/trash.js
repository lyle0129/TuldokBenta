import { Router } from "express";
import { getTrash, restoreTrashItem } from "../controllers/trashController.js";
import { requirePermission } from "../middleware/auth.js";
import { PERMISSIONS } from "../utils/permissions.js";

const router = Router();

router.get("/", requirePermission(PERMISSIONS.TRASH_VIEW), getTrash);
router.post(
  "/:entityType/:id/restore",
  requirePermission(PERMISSIONS.TRASH_RESTORE),
  restoreTrashItem
);

export default router;
