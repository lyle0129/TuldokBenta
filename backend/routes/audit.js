import { Router } from "express";
import { getShopAuditLog } from "../controllers/auditController.js";
import { requirePermission } from "../middleware/auth.js";
import { PERMISSIONS } from "../utils/permissions.js";

const router = Router();

router.get("/", requirePermission(PERMISSIONS.AUDIT_VIEW), getShopAuditLog);

export default router;
