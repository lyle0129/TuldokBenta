import { Router } from "express";
import {
  listPayProfiles,
  upsertPayProfile,
} from "../controllers/payrollProfilesController.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();
const managerUp = requireRole("manager", "super_admin");

router.get("/profiles", managerUp, listPayProfiles);
router.put("/profiles/:userId", managerUp, upsertPayProfile);

export default router;
