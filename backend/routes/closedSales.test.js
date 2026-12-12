import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET ??= "a".repeat(40);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(40);
process.env.NODE_ENV ??= "test";

const { default: closedSalesRouter } = await import("./closedSales.js");

const routeLayerFor = (method, path) =>
  closedSalesRouter.stack.find(
    (layer) => layer.route?.path === path && layer.route.methods?.[method]
  );

describe("closedSales routes", () => {
  test("keeps GET / and PUT /:id open to all shop roles", () => {
    assert.equal(routeLayerFor("get", "/").route.stack.length, 1);
    assert.equal(routeLayerFor("put", "/:id").route.stack.length, 1);
  });

  test("restricts DELETE /:id to manager and super_admin", () => {
    const deleteLayer = routeLayerFor("delete", "/:id");
    assert.ok(deleteLayer, "DELETE /:id route must exist");
    assert.equal(deleteLayer.route.stack.length, 2);

    const guard = deleteLayer.route.stack[0].handle;

    const invokeGuard = (role) => {
      let statusCode = null;
      let body = null;
      let nextCalled = false;
      const req = { user: { id: 1, role } };
      const res = {
        status(code) {
          statusCode = code;
          return this;
        },
        json(payload) {
          body = payload;
          return this;
        },
      };
      guard(req, res, () => {
        nextCalled = true;
      });
      return { statusCode, body, nextCalled };
    };

    const workerResult = invokeGuard("worker");
    assert.equal(workerResult.nextCalled, false);
    assert.equal(workerResult.statusCode, 403);

    const managerResult = invokeGuard("manager");
    assert.equal(managerResult.nextCalled, true);

    const superAdminResult = invokeGuard("super_admin");
    assert.equal(superAdminResult.nextCalled, true);
  });
});
