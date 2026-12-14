// middleware/auth.js
// Who is asking, resolved once, before any controller runs.
//
// Nothing here reads the database. Everything a request needs to be authorised
// — id, username, role, shop list — is already inside the access token, which
// is what keeps the till's hot path at the one query the controller itself
// makes. The cost is that a change to someone's role or assignments does not
// reach them until their token is refreshed; see utils/tokens.js.

import { verifyAccessToken } from "../utils/tokens.js";
import { MANAGER_DEFAULT_PERMISSIONS } from "../utils/permissions.js";

/**
 * The strict JWT guard. Verifies the bearer token or answers 401 — no bypass, ever.
 */
export const requireAuth = (req, res, next) => {
  const header = req.header("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  const payload = token && verifyAccessToken(token);

  if (!payload) {
    return res.status(401).json({ message: "Sign in to continue" });
  }

  // Read field by field rather than spread: the token is attacker-supplied
  // input once it has been verified as *ours*, and a claim we did not put there
  // has no business landing on req.user.
  req.user = {
    id: payload.sub,
    username: payload.username,
    role: payload.role,
    shops: payload.shops ?? [],
    ...(Array.isArray(payload.permissions) ? { permissions: payload.permissions } : {}),
  };

  next();
};

/**
 * Role gate. Attached per route, never to a whole router.
 *
 * GET /api/inventory is worker-accessible because the till renders its catalog
 * from it, while POST/PUT/DELETE on the same path are manager-and-up — so the
 * unit this can be applied to is the route, not the router.
 */
export const requireRole =
  (...roles) =>
  (req, res, next) =>
    roles.includes(req.user?.role)
      ? next()
      : res.status(403).json({ message: "You do not have access to this action" });

/**
 * Granular capability gate for shop-scoped delegated manager routes (ADR-003).
 *
 * - super_admin: always allowed
 * - explicit permissions array in JWT: check membership
 * - legacy pre-v2 manager JWT without permissions claim: fall back to MANAGER_DEFAULT_PERMISSIONS
 * - everyone else (workers, missing user): 403
 */
export const requirePermission =
  (...permissions) =>
  (req, res, next) => {
    if (req.user?.role === "super_admin") {
      return next();
    }
    if (req.user?.role !== "manager") {
      return res.status(403).json({ message: "You do not have permission for this action" });
    }
    if (Array.isArray(req.user.permissions)) {
      if (permissions.some((permission) => req.user.permissions.includes(permission))) {
        return next();
      }
      return res.status(403).json({ message: "You do not have permission for this action" });
    }
    if (req.user.permissions === undefined) {
      if (permissions.some((permission) => MANAGER_DEFAULT_PERMISSIONS.includes(permission))) {
        return next();
      }
    }
    return res.status(403).json({ message: "You do not have permission for this action" });
  };
