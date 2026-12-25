// controllers/teamWorkersController.js
// Shop-scoped worker management for delegated managers (`workers.manage`)
// and super admins. Mounted behind requireAuth + resolveShop at /api/team.
//
// Security invariants (ADR-003):
//   1. Can ONLY list/create/modify accounts with role = 'worker' (403 on
//      any manager or super_admin target, and 403 if creation attempts to set
//      a non-worker role).
//   2. Newly created workers are auto-assigned ONLY to req.shopId, with
//      manager_id = req.user.id, created_by = req.user.id, and
//      must_change_password = TRUE.
//   3. Non-super_admin callers can only read/mutate workers assigned to
//      req.shopId whose manager_id IS NULL or equals req.user.id (404 otherwise).
//   4. Responses always pass through toPublicUser (never leaking password_hash
//      or token_version).

import { sql } from "../config/db.js";
import {
  hashPassword,
  assertPasswordPolicy,
  normalizeUsername,
} from "../utils/passwords.js";
import { toPublicUser } from "../utils/users.js";
import { toErrorResponse } from "../utils/saleItems.js";
import { auditQuery, diff, ACTIONS } from "../utils/audit.js";
import { canActorManageWorker, parseKioskWorkerIds } from "../utils/workforce.js";

const UNIQUE_VIOLATION = "23505";

const pgCode = (error) => error?.code ?? error?.sourceError?.code ?? null;

const asId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const fail = (res, error, context) => {
  const { status, message } = toErrorResponse(error);
  if (status === 500) console.error(context, error);
  return res.status(status).json({ message });
};

const resolveShopContext = (req, res) => {
  const shopId = asId(req.shopId);
  if (!shopId) {
    res.status(400).json({ message: "Shop context is required" });
    return null;
  }
  return shopId;
};

const filterShopIdsForActor = (rawShopIds, req, shopId) => {
  const list = (rawShopIds ?? [shopId]).map(Number);
  if (req.user?.role === "super_admin") return list;

  const allowed = new Set(
    Array.isArray(req.user?.shops) && req.user.shops.length > 0
      ? req.user.shops.map(Number)
      : [shopId]
  );
  allowed.add(shopId);
  return list.filter((sid) => allowed.has(sid));
};

const toPublicWorker = (row, shopIds) => ({
  ...toPublicUser(row),
  manager_id: row.manager_id ?? null,
  shop_ids: (shopIds ?? row.shop_ids ?? []).map(Number),
  kiosk_worker_ids: (row.kiosk_worker_ids ?? []).map(Number),
});

/**
 * Loads a target user by `:id` and enforces:
 *   - 404 if missing or invalid id
 *   - 403 if target.role !== "worker"
 *   - 404 if target is not assigned to `shopId`
 *   - 404 if caller is not super_admin and target.manager_id belongs to another manager
 */
const findScopedWorker = async (db, req, res, shopId) => {
  const id = asId(req.params?.id);
  if (!id) {
    res.status(404).json({ message: "Worker not found" });
    return null;
  }

  const [target] = await db`
    SELECT u.*,
           EXISTS (
             SELECT 1 FROM user_shops us
              WHERE us.user_id = u.id AND us.shop_id = ${shopId}
           ) AS in_shop,
           COALESCE(
             ARRAY(
               SELECT us2.shop_id
                 FROM user_shops us2
                WHERE us2.user_id = u.id
                ORDER BY us2.shop_id
             ),
             '{}'::int[]
           ) AS shop_ids
      FROM users u
     WHERE u.id = ${id}
  `;

  if (!target) {
    res.status(404).json({ message: "Worker not found" });
    return null;
  }

  if (target.role !== "worker") {
    res.status(403).json({ message: "Only worker accounts can be managed here" });
    return null;
  }

  if (!target.in_shop) {
    res.status(404).json({ message: "Worker not found" });
    return null;
  }

  const isSuperAdmin = req.user?.role === "super_admin";
  if (
    !isSuperAdmin &&
    target.manager_id !== null &&
    target.manager_id !== undefined &&
    Number(target.manager_id) !== Number(req.user?.id)
  ) {
    res.status(404).json({ message: "Worker not found" });
    return null;
  }

  return target;
};

export const makeTeamWorkersHandlers = (
  db = sql,
  writeAudit = auditQuery,
  { hash = hashPassword, checkPassword = assertPasswordPolicy } = {}
) => {
  // GET /api/team/workers
  const listWorkers = async (req, res) => {
    try {
      const shopId = resolveShopContext(req, res);
      if (!shopId) return;

      const isSuperAdmin = req.user?.role === "super_admin";
      const actorId = asId(req.user?.id);
      if (!isSuperAdmin && !actorId) {
        return res.status(403).json({ message: "You do not have permission for this action" });
      }

      const rows = await db`
        SELECT u.id, u.username, u.full_name, u.role, u.is_active,
               u.must_change_password, u.last_login_at, u.manager_id,
               COALESCE(
                 ARRAY_AGG(us_all.shop_id ORDER BY us_all.shop_id)
                   FILTER (WHERE us_all.shop_id IS NOT NULL),
                 '{}'::int[]
               ) AS shop_ids,
               COALESCE(
                 ARRAY(
                   SELECT kcw.worker_user_id
                     FROM kiosk_clock_in_workers kcw
                    WHERE kcw.kiosk_user_id = u.id
                    ORDER BY kcw.worker_user_id
                 ),
                 '{}'::int[]
               ) AS kiosk_worker_ids
          FROM users u
          INNER JOIN user_shops us_scope
             ON us_scope.user_id = u.id AND us_scope.shop_id = ${shopId}
          LEFT JOIN user_shops us_all
             ON us_all.user_id = u.id
         WHERE u.role = 'worker'
           AND (${isSuperAdmin}::boolean OR u.manager_id IS NULL OR u.manager_id = ${actorId}::int)
         GROUP BY u.id
         ORDER BY u.is_active DESC, u.username ASC
      `;

      return res.status(200).json(
        rows.map((row) =>
          toPublicWorker(row, filterShopIdsForActor(row.shop_ids, req, shopId))
        )
      );
    } catch (error) {
      return fail(res, error, "Error listing shop workers");
    }
  };

  // POST /api/team/workers
  const createWorker = async (req, res) => {
    try {
      const shopId = resolveShopContext(req, res);
      if (!shopId) return;

      const actorId = asId(req.user?.id);
      if (!actorId) {
        return res.status(403).json({ message: "You do not have permission for this action" });
      }

      const body = req.body ?? {};
      if (body.role !== undefined && body.role !== "worker") {
        return res.status(403).json({ message: "Only worker accounts can be created here" });
      }

      const username = normalizeUsername(body.username);
      if (!username) return res.status(400).json({ message: "Username is required" });
      if (username.length > 50) {
        return res.status(400).json({ message: "Username must be 50 characters or fewer" });
      }

      const fullName = String(body.full_name ?? "").trim();
      if (!fullName) return res.status(400).json({ message: "Full name is required" });

      checkPassword(body.password);

      const [{ id }] = await db`
        SELECT nextval(pg_get_serial_sequence('users', 'id'))::int AS id
      `;

      const passwordHash = await hash(body.password);

      const [rows] = await db.transaction([
        db`
          INSERT INTO users (
            id, username, password_hash, full_name, role,
            must_change_password, created_by, manager_id
          )
          VALUES (
            ${id}, ${username}, ${passwordHash}, ${fullName}, 'worker',
            TRUE, ${actorId}, ${actorId}
          )
          RETURNING *
        `,
        db`
          INSERT INTO user_shops (user_id, shop_id) VALUES (${id}, ${shopId})
        `,
        writeAudit(req, {
          action: ACTIONS.user.create,
          shop_id: shopId,
          entity_type: "user",
          entity_id: id,
          entity_label: username,
          changes: {
            after: {
              username,
              full_name: fullName,
              role: "worker",
              must_change_password: true,
              manager_id: actorId,
              shop_ids: [shopId],
            },
          },
        }),
      ]);

      return res.status(201).json(toPublicWorker(rows[0], [shopId]));
    } catch (error) {
      if (pgCode(error) === UNIQUE_VIOLATION) {
        return res.status(409).json({ message: "That username is already taken" });
      }
      return fail(res, error, "Error creating worker");
    }
  };

  // PUT /api/team/workers/:id
  const updateWorker = async (req, res) => {
    try {
      const shopId = resolveShopContext(req, res);
      if (!shopId) return;

      const target = await findScopedWorker(db, req, res, shopId);
      if (!target) return;

      const body = req.body ?? {};
      if (body.role !== undefined && body.role !== "worker") {
        return res.status(403).json({ message: "A worker's role cannot be changed" });
      }

      if (body.username !== undefined && normalizeUsername(body.username) !== target.username) {
        return res.status(400).json({ message: "A username cannot be changed" });
      }

      const fullName =
        body.full_name === undefined ? target.full_name : String(body.full_name).trim();
      if (!fullName) return res.status(400).json({ message: "Full name is required" });

      const [rows] = await db.transaction([
        db`
          UPDATE users
             SET full_name = ${fullName}
           WHERE id = ${target.id} AND role = 'worker'
           RETURNING *
        `,
        writeAudit(req, {
          action: ACTIONS.user.update,
          shop_id: shopId,
          entity_type: "user",
          entity_id: target.id,
          entity_label: target.username,
          changes: diff(target, { full_name: fullName }, ["full_name"]),
        }),
      ]);

      const scopedShopIds = filterShopIdsForActor(target.shop_ids, req, shopId);
      return res.status(200).json(toPublicWorker(rows[0], scopedShopIds));
    } catch (error) {
      return fail(res, error, "Error updating worker");
    }
  };

  // POST /api/team/workers/:id/deactivate | /reactivate
  const setWorkerActive = (active) => async (req, res) => {
    try {
      const shopId = resolveShopContext(req, res);
      if (!shopId) return;

      const target = await findScopedWorker(db, req, res, shopId);
      if (!target) return;

      const scopedShopIds = filterShopIdsForActor(target.shop_ids, req, shopId);

      if (!active && target.id === req.user?.id) {
        return res.status(409).json({ message: "You cannot deactivate your own account" });
      }

      if (target.is_active === active) {
        return res.status(200).json(toPublicWorker(target, scopedShopIds));
      }

      const update = active
        ? db`
            UPDATE users
               SET is_active = TRUE
             WHERE id = ${target.id} AND role = 'worker'
             RETURNING *
          `
        : db`
            UPDATE users
               SET is_active = FALSE,
                   token_version = token_version + 1
             WHERE id = ${target.id} AND role = 'worker'
             RETURNING *
          `;

      const [rows] = await db.transaction([
        update,
        writeAudit(req, {
          action: active ? ACTIONS.user.reactivate : ACTIONS.user.deactivate,
          shop_id: shopId,
          entity_type: "user",
          entity_id: target.id,
          entity_label: target.username,
          changes: {
            before: { is_active: target.is_active },
            after: { is_active: active },
          },
        }),
      ]);

      return res.status(200).json(toPublicWorker(rows[0], scopedShopIds));
    } catch (error) {
      return fail(res, error, "Error changing worker status");
    }
  };

  // POST /api/team/workers/:id/reset-password
  const resetWorkerPassword = async (req, res) => {
    try {
      const shopId = resolveShopContext(req, res);
      if (!shopId) return;

      const target = await findScopedWorker(db, req, res, shopId);
      if (!target) return;

      const { password } = req.body ?? {};
      checkPassword(password);

      const passwordHash = await hash(password);

      await db.transaction([
        db`
          UPDATE users
             SET password_hash = ${passwordHash},
                 must_change_password = TRUE,
                 token_version = token_version + 1
           WHERE id = ${target.id} AND role = 'worker'
        `,
        writeAudit(req, {
          action: ACTIONS.user.passwordReset,
          shop_id: shopId,
          entity_type: "user",
          entity_id: target.id,
          entity_label: target.username,
          changes: null,
        }),
      ]);

      return res
        .status(200)
        .json({ message: "Password reset. They must change it at next sign-in." });
    } catch (error) {
      return fail(res, error, "Error resetting worker password");
    }
  };

  // GET /api/team/workers/clock-in-candidates
  const listClockInCandidates = async (req, res) => {
    try {
      const shopId = resolveShopContext(req, res);
      if (!shopId) return;

      const isSuperAdmin = req.user?.role === "super_admin";
      const actorId = asId(req.user?.id);
      if (!isSuperAdmin && !actorId) {
        return res
          .status(403)
          .json({ message: "You do not have permission for this action" });
      }

      const rows = await db`
        SELECT u.id, u.username, u.full_name, u.is_active
          FROM users u
         WHERE u.role = 'worker'
           AND (${isSuperAdmin}::boolean OR u.manager_id IS NULL OR u.manager_id = ${actorId}::int)
         ORDER BY u.is_active DESC, u.full_name ASC, u.username ASC
      `;

      return res.status(200).json(
        rows.map((row) => ({
          id: Number(row.id),
          username: row.username,
          full_name: row.full_name,
          is_active: Boolean(row.is_active),
        }))
      );
    } catch (error) {
      return fail(res, error, "Error listing Time Clock worker candidates");
    }
  };

  // PUT /api/team/workers/:id/kiosk-workers
  const setWorkerKioskWorkers = async (req, res) => {
    try {
      const shopId = resolveShopContext(req, res);
      if (!shopId) return;

      const target = await findScopedWorker(db, req, res, shopId);
      if (!target) return;

      const parsed = parseKioskWorkerIds(req.body?.worker_ids, target.id);
      if (!parsed.ok) {
        return res.status(400).json({ message: parsed.message });
      }
      const workerIds = parsed.value;

      const isSuperAdmin = req.user?.role === "super_admin";
      if (workerIds.length > 0) {
        const candidateRows = await db`
          SELECT id, role, manager_id
            FROM users
           WHERE id = ANY(${workerIds}::int[])
        `;
        if (candidateRows.length !== workerIds.length) {
          return res
            .status(400)
            .json({ message: "One or more selected workers do not exist" });
        }
        if (candidateRows.some((row) => row.role !== "worker")) {
          return res.status(400).json({
            message: "Only worker accounts can be added to a Time Clock list",
          });
        }
        if (
          !isSuperAdmin &&
          candidateRows.some((row) => !canActorManageWorker(req.user, row))
        ) {
          return res.status(403).json({
            message:
              "You do not have permission to assign one or more of the selected workers",
          });
        }
      }

      const beforeRows = await db`
        SELECT worker_user_id
          FROM kiosk_clock_in_workers
         WHERE kiosk_user_id = ${target.id}
         ORDER BY worker_user_id
      `;
      const before = beforeRows.map((row) => Number(row.worker_user_id));

      await db.transaction([
        db`DELETE FROM kiosk_clock_in_workers WHERE kiosk_user_id = ${target.id}`,
        ...workerIds.map(
          (workerId) => db`
            INSERT INTO kiosk_clock_in_workers (kiosk_user_id, worker_user_id, assigned_by)
            VALUES (${target.id}, ${workerId}, ${req.user?.id ?? null})
          `
        ),
        writeAudit(req, {
          action: ACTIONS.user.kioskWorkersChanged,
          shop_id: shopId,
          entity_type: "user",
          entity_id: target.id,
          entity_label: target.username,
          changes: {
            before: { worker_ids: before },
            after: { worker_ids: workerIds },
          },
        }),
      ]);

      return res.status(200).json({
        ...toPublicWorker(
          target,
          filterShopIdsForActor(target.shop_ids, req, shopId)
        ),
        kiosk_worker_ids: workerIds,
      });
    } catch (error) {
      return fail(res, error, "Error updating worker Time Clock list");
    }
  };

  return {
    listWorkers,
    listClockInCandidates,
    createWorker,
    updateWorker,
    setWorkerKioskWorkers,
    deactivateWorker: setWorkerActive(false),
    reactivateWorker: setWorkerActive(true),
    resetWorkerPassword,
  };
};

export const {
  listWorkers,
  listClockInCandidates,
  createWorker,
  updateWorker,
  setWorkerKioskWorkers,
  deactivateWorker,
  reactivateWorker,
  resetWorkerPassword,
} = makeTeamWorkersHandlers();
