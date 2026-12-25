import { Router } from "express";
import {
  listWorkers,
  listClockInCandidates,
  createWorker,
  updateWorker,
  setWorkerKioskWorkers,
  deactivateWorker,
  reactivateWorker,
  resetWorkerPassword,
} from "../controllers/teamWorkersController.js";
import { requirePermission } from "../middleware/auth.js";
import { PERMISSIONS } from "../utils/permissions.js";

const router = Router();

const guard = requirePermission(PERMISSIONS.WORKERS_MANAGE);

router.get("/workers", guard, listWorkers);
router.get("/workers/clock-in-candidates", guard, listClockInCandidates);
router.post("/workers", guard, createWorker);
router.put("/workers/:id", guard, updateWorker);
router.put("/workers/:id/kiosk-workers", guard, setWorkerKioskWorkers);
router.post("/workers/:id/deactivate", guard, deactivateWorker);
router.post("/workers/:id/reactivate", guard, reactivateWorker);
router.post("/workers/:id/reset-password", guard, resetWorkerPassword);

export default router;
