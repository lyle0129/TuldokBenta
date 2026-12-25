import { Router } from "express";
import {
  listPayProfiles,
  upsertPayProfile,
} from "../controllers/payrollProfilesController.js";
import {
  listAdjustments,
  createAdjustment,
  deleteAdjustment,
  previewPayslip,
  listPayslips,
  getPayslipById,
  createPayslip,
  updatePayslipStatus,
  deletePayslip,
  getMyPayslips,
} from "../controllers/payrollController.js";
import {
  listCommissionTypes,
  createCommissionType,
  updateCommissionType,
  deleteCommissionType,
} from "../controllers/commissionsController.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();
const managerUp = requireRole("manager", "super_admin");
const allShopRoles = requireRole("worker", "manager", "super_admin");

router.get("/profiles", managerUp, listPayProfiles);
router.put("/profiles/:userId", managerUp, upsertPayProfile);

router.get("/commissions", managerUp, listCommissionTypes);
router.post("/commissions", managerUp, createCommissionType);
router.put("/commissions/:id", managerUp, updateCommissionType);
router.delete("/commissions/:id", managerUp, deleteCommissionType);

router.get("/adjustments", managerUp, listAdjustments);
router.post("/adjustments", managerUp, createAdjustment);
router.delete("/adjustments/:id", managerUp, deleteAdjustment);

// Specific payslip paths must be registered before parameterized /:id
router.get("/payslips/mine", allShopRoles, getMyPayslips);
router.post("/payslips/preview", managerUp, previewPayslip);

router.get("/payslips", managerUp, listPayslips);
router.post("/payslips", managerUp, createPayslip);
router.get("/payslips/:id", managerUp, getPayslipById);
router.patch("/payslips/:id/status", managerUp, updatePayslipStatus);
router.delete("/payslips/:id", managerUp, deletePayslip);

export default router;
