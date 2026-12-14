import { Router } from "express";
import {
  getMyAttendance,
  getTimeClock,
  clockIn,
  clockOut,
  listAttendance,
  createAttendance,
  updateAttendance,
  deleteAttendance,
} from "../controllers/attendanceController.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();
const managerUp = requireRole("manager", "super_admin");
const allShopRoles = requireRole("worker", "manager", "super_admin");

router.get("/mine", allShopRoles, getMyAttendance);
router.get("/kiosk", allShopRoles, getTimeClock);
router.post("/clock-in", allShopRoles, clockIn);
router.post("/clock-out", allShopRoles, clockOut);

router.get("/", managerUp, listAttendance);
router.post("/", managerUp, createAttendance);
router.put("/:id", managerUp, updateAttendance);
router.delete("/:id", managerUp, deleteAttendance);

export default router;
