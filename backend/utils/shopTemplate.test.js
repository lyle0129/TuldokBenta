import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET ??= "a".repeat(40);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(40);
process.env.NODE_ENV ??= "test";

const { parseShopTemplateOptions } = await import("./shopTemplate.js");
const { makeCreateShop } = await import("../controllers/adminShopsController.js");
const { ACTIONS } = await import("./audit.js");

const invokeHandler = async (handler, req) => {
  let statusCode = null;
  let body = null;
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
  await handler(req, res);
  return { statusCode, body };
};

describe("parseShopTemplateOptions", () => {
  test("returns disabled template options when template_shop_id is omitted or empty", () => {
    for (const raw of [undefined, null, ""]) {
      assert.deepEqual(parseShopTemplateOptions({ template_shop_id: raw }), {
        templateShopId: null,
        copyInventory: false,
        copyServices: false,
        copyStock: false,
        error: null,
      });
    }
  });

  test("defaults copy_inventory and copy_services to true and copy_stock to false", () => {
    assert.deepEqual(parseShopTemplateOptions({ template_shop_id: "3" }), {
      templateShopId: 3,
      copyInventory: true,
      copyServices: true,
      copyStock: false,
      error: null,
    });
  });

  test("forces copyStock false when copy_inventory is false and rejects invalid inputs", () => {
    assert.deepEqual(
      parseShopTemplateOptions({
        template_shop_id: 2,
        copy_inventory: false,
        copy_services: true,
        copy_stock: true,
      }),
      {
        templateShopId: 2,
        copyInventory: false,
        copyServices: true,
        copyStock: false,
        error: null,
      }
    );

    assert.ok(parseShopTemplateOptions({ template_shop_id: "abc" }).error);
    assert.ok(parseShopTemplateOptions({ template_shop_id: 0 }).error);
    assert.ok(parseShopTemplateOptions({ template_shop_id: true }).error);
    assert.ok(
      parseShopTemplateOptions({
        template_shop_id: 1,
        copy_inventory: "yes",
      }).error
    );
    assert.ok(
      parseShopTemplateOptions({
        template_shop_id: 1,
        copy_inventory: false,
        copy_services: false,
      }).error
    );
  });
});

describe("makeCreateShop with optional template cloning", () => {
  const buildDb = ({ templateShop = null, clonedInvIds = [], clonedSvcIds = [] } = {}) => {
    const queries = [];
    const txStatements = [];

    const db = (strings, ...values) => {
      const sqlText = strings.join("?").replace(/\s+/g, " ").trim();
      const entry = { sqlText, values };
      queries.push(entry);

      if (sqlText.includes("SELECT id, name, slug FROM shops WHERE id =")) {
        return Promise.resolve(templateShop ? [templateShop] : []);
      }
      if (sqlText.includes("SELECT nextval")) {
        return Promise.resolve([{ id: 7 }]);
      }
      if (sqlText.includes("INSERT INTO shops")) {
        return { _tag: "shop", sqlText, values, result: [{ id: 7, name: values[1], slug: values[2] }] };
      }
      if (sqlText.includes("INSERT INTO inventory")) {
        return { _tag: "inventory", sqlText, values, result: clonedInvIds.map((id) => ({ id })) };
      }
      if (sqlText.includes("INSERT INTO services")) {
        return { _tag: "services", sqlText, values, result: clonedSvcIds.map((id) => ({ id })) };
      }
      return { _tag: "other", sqlText, values, result: [] };
    };

    db.transaction = async (stmts) => {
      txStatements.push(...stmts);
      return stmts.map((s) => s?.result ?? []);
    };

    return { db, queries, txStatements };
  };

  test("returns 404 when template_shop_id does not exist", async () => {
    const { db } = buildDb({ templateShop: null });
    const handler = makeCreateShop(db, () => ({ _tag: "audit" }));

    const res = await invokeHandler(handler, {
      user: { id: 1, role: "super_admin" },
      body: { name: "Cubao Branch", template_shop_id: 99 },
    });

    assert.equal(res.statusCode, 404);
    assert.match(res.body.message, /Template shop not found/i);
  });

  test("creates shop without template and seeds payment methods and default commission types", async () => {
    const auditEvents = [];
    const { db, txStatements } = buildDb();
    const handler = makeCreateShop(db, (_req, event) => {
      auditEvents.push(event);
      return { _tag: "audit", result: [] };
    });

    const res = await invokeHandler(handler, {
      user: { id: 1, role: "super_admin" },
      body: { name: "Cubao Branch" },
    });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.id, 7);
    assert.equal(res.body.cloned_from, undefined);
    assert.equal(
      txStatements.some((s) => s.sqlText?.includes("INSERT INTO commission_types")),
      true
    );
    assert.equal(
      txStatements.some((s) => s.sqlText?.includes("INSERT INTO inventory")),
      false
    );
    assert.equal(
      txStatements.some((s) => s.sqlText?.includes("INSERT INTO services")),
      false
    );
    assert.equal(auditEvents[0].action, ACTIONS.shop.create);
    assert.equal(auditEvents[0].changes.template, undefined);
  });

  test("clones commission_types, inventory (stock 0), services, and service_commissions atomically", async () => {
    const auditEvents = [];
    const { db, txStatements } = buildDb({
      templateShop: { id: 1, name: "Spincredible Cutcut", slug: "spincredible-cutcut" },
      clonedInvIds: [101, 102, 103],
      clonedSvcIds: [201, 202],
    });
    const handler = makeCreateShop(db, (_req, event) => {
      auditEvents.push(event);
      return { _tag: "audit", result: [] };
    });

    const res = await invokeHandler(handler, {
      user: { id: 1, role: "super_admin" },
      body: {
        name: "Cubao Branch",
        template_shop_id: 1,
        copy_inventory: true,
        copy_services: true,
        copy_stock: false,
      },
    });

    assert.equal(res.statusCode, 201);
    assert.deepEqual(res.body.cloned_from, {
      shop_id: 1,
      name: "Spincredible Cutcut",
      inventory_count: 3,
      services_count: 2,
    });
    const invStmt = txStatements.find((s) => s._tag === "inventory");
    assert.ok(invStmt);
    assert.equal(invStmt.values[1], false); // copyStock = false
    assert.equal(
      txStatements.some((s) => s._tag === "services"),
      true
    );
    assert.equal(
      txStatements.some((s) => s.sqlText?.includes("INSERT INTO service_commissions")),
      true
    );
    assert.deepEqual(auditEvents[0].changes.template, {
      shop_id: 1,
      slug: "spincredible-cutcut",
      copy_inventory: true,
      copy_services: true,
      copy_stock: false,
    });
  });

  test("skips services and service_commissions when copy_services is false", async () => {
    const { db, txStatements } = buildDb({
      templateShop: { id: 1, name: "Spincredible Cutcut", slug: "spincredible-cutcut" },
      clonedInvIds: [101],
    });
    const handler = makeCreateShop(db, () => ({ _tag: "audit", result: [] }));

    const res = await invokeHandler(handler, {
      user: { id: 1, role: "super_admin" },
      body: {
        name: "Inventory Only",
        template_shop_id: 1,
        copy_inventory: true,
        copy_services: false,
        copy_stock: true,
      },
    });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.cloned_from.inventory_count, 1);
    assert.equal(res.body.cloned_from.services_count, 0);
    assert.equal(
      txStatements.find((s) => s._tag === "inventory").values[1],
      true
    );
    assert.equal(
      txStatements.some((s) => s._tag === "services"),
      false
    );
    assert.equal(
      txStatements.some((s) => s.sqlText?.includes("INSERT INTO service_commissions")),
      false
    );
  });
});
