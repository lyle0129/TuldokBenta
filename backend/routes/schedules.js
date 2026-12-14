import { Router } from "express";
import {
  listSchedules,
  bulkUpsertSchedules,
  getMySchedules,
} from "../controllers/schedulesController.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();
const managerUp = requireRole("manager", "super_admin");
const allShopRoles = requireRole("worker", "manager", "super_admin");

router.get("/", managerUp, listSchedules);
router.put("/bulk", managerUp, bulkUpsertSchedules);
router.get("/mine", allShopRoles, getMySchedules);

export default router;
