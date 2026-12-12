import { Router } from "express";
import { getTrash, restoreTrashItem } from "../controllers/trashController.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();

// Phase 2 (Chunk 05/06) swaps these to requirePermission("trash.view") and
// requirePermission("trash.restore").
router.get("/", requireRole("manager", "super_admin"), getTrash);
router.post(
  "/:entityType/:id/restore",
  requireRole("manager", "super_admin"),
  restoreTrashItem
);

export default router;
