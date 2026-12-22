import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET ??= "a".repeat(40);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(40);
process.env.NODE_ENV ??= "test";

const { default: trashRouter } = await import("./trash.js");
const { makeTrashHandlers } = await import("../controllers/trashController.js");
const { ACTIONS } = await import("../utils/audit.js");
const { PERMISSIONS, MANAGER_DEFAULT_PERMISSIONS } = await import(
  "../utils/permissions.js"
);

const routeLayerFor = (method, path) =>
  trashRouter.stack.find(
    (layer) => layer.route?.path === path && layer.route.methods?.[method]
  );

const invokeMiddleware = (fn, req) => {
  let statusCode = null;
  let body = null;
  let nextCalled = false;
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
  fn(req, res, () => {
    nextCalled = true;
  });
  return { statusCode, body, nextCalled };
};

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

/**
 * Creates a lightweight mock `sql` tag + `.transaction([...])` runner that
 * records every SQL text & interpolated parameter in sequence and returns
 * scripted results.
 */
const createMockSql = (scriptedResults = [], txResult = null) => {
  const calls = [];
  let cursor = 0;

  const sql = (strings, ...values) => {
    const queryText = strings.join("?");
    const entry = { queryText, values };
    calls.push(entry);
    const result = scriptedResults[cursor++];
    if (result instanceof Error) {
      return Promise.reject(result);
    }
    return Promise.resolve(result ?? []);
  };

  sql.transaction = async (queries) => {
    const resolved = await Promise.all(queries);
    if (txResult instanceof Error) throw txResult;
    if (Array.isArray(txResult)) return txResult;
    return resolved;
  };

  sql.calls = calls;
  return sql;
};

const mockAuditQuery = (req, event) =>
  Promise.resolve({ __audit: true, shopId: req.shopId, event });

describe("trash routes", () => {
  test("guards GET / with requirePermission(trash.view)", () => {
    const layer = routeLayerFor("get", "/");
    assert.ok(layer, "GET / must exist");
    assert.equal(layer.route.stack.length, 2);
    const guard = layer.route.stack[0].handle;

    const worker = invokeMiddleware(guard, {
      user: { id: 1, role: "worker", permissions: [] },
    });
    assert.equal(worker.nextCalled, false);
    assert.equal(worker.statusCode, 403);

    const managerGranted = invokeMiddleware(guard, {
      user: { id: 2, role: "manager", permissions: [PERMISSIONS.TRASH_VIEW] },
    });
    assert.equal(managerGranted.nextCalled, true);

    const managerRevoked = invokeMiddleware(guard, {
      user: { id: 2, role: "manager", permissions: [] },
    });
    assert.equal(managerRevoked.nextCalled, false);
    assert.equal(managerRevoked.statusCode, 403);

    // Legacy pre-v2 manager token without permissions claim falls back to defaults
    const legacyManager = invokeMiddleware(guard, {
      user: { id: 2, role: "manager" },
    });
    assert.equal(legacyManager.nextCalled, true);

    const superAdmin = invokeMiddleware(guard, {
      user: { id: 3, role: "super_admin", permissions: [] },
    });
    assert.equal(superAdmin.nextCalled, true);
  });

  test("guards POST /:entityType/:id/restore with requirePermission(trash.restore)", () => {
    const layer = routeLayerFor("post", "/:entityType/:id/restore");
    assert.ok(layer, "POST /:entityType/:id/restore must exist");
    assert.equal(layer.route.stack.length, 2);
    const guard = layer.route.stack[0].handle;

    const worker = invokeMiddleware(guard, {
      user: { id: 1, role: "worker", permissions: [] },
    });
    assert.equal(worker.nextCalled, false);
    assert.equal(worker.statusCode, 403);

    // Default manager permissions do NOT include trash.restore
    const managerDefault = invokeMiddleware(guard, {
      user: { id: 2, role: "manager", permissions: [...MANAGER_DEFAULT_PERMISSIONS] },
    });
    assert.equal(managerDefault.nextCalled, false);
    assert.equal(managerDefault.statusCode, 403);

    // Legacy pre-v2 manager token also does NOT have trash.restore
    const legacyManager = invokeMiddleware(guard, {
      user: { id: 2, role: "manager" },
    });
    assert.equal(legacyManager.nextCalled, false);
    assert.equal(legacyManager.statusCode, 403);

    const managerOptIn = invokeMiddleware(guard, {
      user: { id: 2, role: "manager", permissions: [PERMISSIONS.TRASH_RESTORE] },
    });
    assert.equal(managerOptIn.nextCalled, true);

    const superAdmin = invokeMiddleware(guard, {
      user: { id: 3, role: "super_admin", permissions: [] },
    });
    assert.equal(superAdmin.nextCalled, true);
  });
});

describe("trashController.getTrash", () => {
  test("lists normalized trash items scoped to req.shopId with pagination", async () => {
    const sql = createMockSql([
      [{ total: 2 }],
      [
        {
          entity_type: "inventory",
          id: 9,
          deleted_at: "2026-12-12T12:00:00.000Z",
          deleted_by: 4,
          deleted_by_username: "mgr",
          delete_reason: "Discontinued",
          row_data: {
            item_name: "Bleach",
            price: "15.00",
            stock: 8,
            item_classification: "Cleaner",
          },
        },
        {
          entity_type: "open_sales",
          id: 5,
          deleted_at: "2026-12-12T11:00:00.000Z",
          deleted_by: 2,
          deleted_by_username: "worker1",
          delete_reason: null,
          row_data: {
            invoice_number: "INV-0005",
            items: [{ type: "service", service_name: "Wash", price: "100", qty: 1 }],
            customer_name: "Maria",
            created_at: "2026-12-12T10:00:00.000Z",
          },
        },
      ],
    ]);
    const { getTrash } = makeTrashHandlers(sql, mockAuditQuery);

    const { statusCode, body } = await invokeHandler(getTrash, {
      shopId: 7,
      query: { type: "all", limit: "20", offset: "0" },
    });

    assert.equal(statusCode, 200);
    assert.equal(body.total, 2);
    assert.equal(body.limit, 20);
    assert.equal(body.offset, 0);
    assert.equal(body.items.length, 2);
    assert.equal(body.items[0].entity_type, "inventory");
    assert.equal(body.items[0].label, "Bleach");
    assert.equal(body.items[1].entity_type, "open_sales");
    assert.equal(body.items[1].metadata.total, 100);
    // Verify shop_id scoping in both count and select queries
    assert.ok(sql.calls[0].values.includes(7));
    assert.ok(sql.calls[1].values.includes(7));
  });

  test("supports singular type alias and rejects invalid query params with 400", async () => {
    const sql = createMockSql([[{ total: 0 }], []]);
    const { getTrash } = makeTrashHandlers(sql, mockAuditQuery);

    const ok = await invokeHandler(getTrash, {
      shopId: 3,
      query: { type: "payment_method" },
    });
    assert.equal(ok.statusCode, 200);
    assert.match(sql.calls[0].queryText, /FROM payment_methods/);

    const badType = await invokeHandler(getTrash, {
      shopId: 3,
      query: { type: "bogus" },
    });
    assert.equal(badType.statusCode, 400);

    const badLimit = await invokeHandler(getTrash, {
      shopId: 3,
      query: { limit: "0" },
    });
    assert.equal(badLimit.statusCode, 400);
  });
});

describe("trashController.restoreTrashItem", () => {
  test("returns 400 on unknown entityType and 404 on invalid id or missing row", async () => {
    const sql = createMockSql([[]]);
    const { restoreTrashItem } = makeTrashHandlers(sql, mockAuditQuery);

    const badType = await invokeHandler(restoreTrashItem, {
      shopId: 1,
      params: { entityType: "users", id: "1" },
    });
    assert.equal(badType.statusCode, 400);

    const badId = await invokeHandler(restoreTrashItem, {
      shopId: 1,
      params: { entityType: "inventory", id: "not-a-number" },
    });
    assert.equal(badId.statusCode, 404);

    const missing = await invokeHandler(restoreTrashItem, {
      shopId: 1,
      params: { entityType: "inventory", id: "999" },
    });
    assert.equal(missing.statusCode, 404);
  });

  test("allocates the shop's next free invoice number on open_sales restore and logs previous_invoice_number", async () => {
    const auditEvents = [];
    const trackingAudit = (req, event) => {
      auditEvents.push(event);
      return mockAuditQuery(req, event);
    };
    const sql = createMockSql([
      [
        {
          id: 5,
          shop_id: 1,
          invoice_number: "INV-0000026",
          items: [],
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [{ invoice_prefix: "INV-", next_seq: 30 }], // allocateInvoice
      [
        {
          id: 5,
          shop_id: 1,
          invoice_number: "INV-0000030",
          invoice_seq: 30,
          items: [],
          deleted_at: null,
        },
      ],
    ]);
    const { restoreTrashItem } = makeTrashHandlers(sql, trackingAudit);

    const res = await invokeHandler(restoreTrashItem, {
      shopId: 1,
      params: { entityType: "open_sales", id: "5" },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.previous_invoice_number, "INV-0000026");
    assert.equal(res.body.invoice_number, "INV-0000030");
    assert.match(sql.calls[1].queryText, /deleted_at IS NULL/);
    assert.match(sql.calls[2].queryText, /SET invoice_number = \?,\s+invoice_seq = \?/);
    assert.equal(sql.calls[2].values[0], "INV-0000030");
    assert.equal(sql.calls[2].values[1], 30);
    assert.equal(auditEvents[0].entity_label, "INV-0000030");
    assert.equal(auditEvents[0].changes.previous_invoice_number, "INV-0000026");
    assert.equal(auditEvents[0].changes.invoice_number, "INV-0000030");
  });

  test("returns 409 with shortages when inventory is missing or insufficient on open_sales restore", async () => {
    const sql = createMockSql([
      [
        {
          id: 5,
          shop_id: 1,
          invoice_number: "INV-0005",
          items: [
            { type: "item", item_name: "Bleach", price: 15, qty: 4 },
            { type: "item", item_name: "DeletedSoap", price: 20, qty: 1 },
          ],
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [{ item_name: "Bleach", stock: 2 }], // DeletedSoap missing, Bleach short
    ]);
    const { restoreTrashItem } = makeTrashHandlers(sql, mockAuditQuery);

    const res = await invokeHandler(restoreTrashItem, {
      shopId: 1,
      params: { entityType: "open_sales", id: "5" },
    });
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.shortages.length, 2);
    assert.deepEqual(res.body.shortages[0], {
      item_name: "Bleach",
      needed: 4,
      available: 2,
      reason: "insufficient_stock",
    });
    assert.deepEqual(res.body.shortages[1], {
      item_name: "DeletedSoap",
      needed: 1,
      available: 0,
      reason: "not_found",
    });
  });

  test("restores open_sales atomically with next free invoice, stock re-deduction, and auditQuery", async () => {
    const restoredRow = {
      id: 5,
      shop_id: 1,
      invoice_number: "INV-0000012",
      invoice_seq: 12,
      items: [{ type: "item", item_name: "Bleach", price: 15, qty: 2 }],
      deleted_at: null,
    };
    const sql = createMockSql([
      [
        {
          id: 5,
          shop_id: 1,
          invoice_number: "INV-0005",
          customer_name: "Ana",
          items: [{ type: "item", item_name: "Bleach", price: 15, qty: 2 }],
          delete_reason: "Wrong cancel",
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [{ item_name: "Bleach", stock: 10 }], // stock available
      [{ invoice_prefix: "INV-", next_seq: 12 }], // allocateInvoice
      [], // UPDATE inventory
      [restoredRow], // UPDATE open_sales RETURNING *
    ]);
    const { restoreTrashItem } = makeTrashHandlers(sql, mockAuditQuery);

    const res = await invokeHandler(restoreTrashItem, {
      shopId: 1,
      user: { id: 9, username: "mgr", role: "manager" },
      params: { entityType: "open_sales", id: "5" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.entity_type, "open_sales");
    assert.equal(res.body.id, 5);
    assert.equal(res.body.previous_invoice_number, "INV-0005");
    assert.equal(res.body.invoice_number, "INV-0000012");
    // Check stock update query filtered deleted_at IS NULL and deducted -2
    const stockCall = sql.calls[3];
    assert.match(stockCall.queryText, /UPDATE inventory/);
    assert.match(stockCall.queryText, /deleted_at IS NULL/);
    assert.equal(stockCall.values[0], -2);
    assert.equal(stockCall.values[1], 1);
    assert.equal(stockCall.values[2], "Bleach");
  });

  test("closed_sales skips stock re-deduction when restocked_on_delete is false, renumbers on restore, and re-deducts when true", async () => {
    // Case 1: restocked_on_delete === false
    const sqlNoRestock = createMockSql([
      [
        {
          id: 8,
          shop_id: 2,
          invoice_number: "INV-0008",
          items: [{ type: "item", item_name: "Bleach", price: 15, qty: 2 }],
          restocked_on_delete: false,
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [{ invoice_prefix: "SPN-", next_seq: 19 }], // allocateInvoice
      [
        {
          id: 8,
          invoice_number: "SPN-0000019",
          invoice_seq: 19,
          restocked_on_delete: false,
          deleted_at: null,
        },
      ],
    ]);
    const h1 = makeTrashHandlers(sqlNoRestock, mockAuditQuery);
    const r1 = await invokeHandler(h1.restoreTrashItem, {
      shopId: 2,
      params: { entityType: "closed_sales", id: "8" },
    });
    assert.equal(r1.statusCode, 200);
    assert.equal(r1.body.previous_invoice_number, "INV-0008");
    assert.equal(r1.body.invoice_number, "SPN-0000019");
    assert.equal(
      sqlNoRestock.calls.some((c) => /UPDATE inventory/.test(c.queryText)),
      false
    );

    // Case 2: restocked_on_delete === true -> maps 23514 race to 409
    const raceErr = Object.assign(new Error("check violation"), { code: "23514" });
    const sqlRace = createMockSql(
      [
        [
          {
            id: 9,
            shop_id: 2,
            invoice_number: "INV-0009",
            items: [{ type: "item", item_name: "Bleach", price: 15, qty: 2 }],
            restocked_on_delete: true,
            deleted_at: "2026-12-12T10:00:00.000Z",
          },
        ],
        [{ item_name: "Bleach", stock: 2 }],
        [{ invoice_prefix: "SPN-", next_seq: 20 }], // allocateInvoice
      ],
      raceErr
    );
    const h2 = makeTrashHandlers(sqlRace, mockAuditQuery);
    const r2 = await invokeHandler(h2.restoreTrashItem, {
      shopId: 2,
      params: { entityType: "closed_sales", id: "9" },
    });
    assert.equal(r2.statusCode, 409);
  });

  test("restores inventory, services, and payment_methods and detects 409 key conflicts", async () => {
    const auditEvents = [];
    const trackingAudit = (req, event) => {
      auditEvents.push(event);
      return mockAuditQuery(req, event);
    };

    // Inventory restore success
    const invSql = createMockSql([
      [
        {
          id: 10,
          shop_id: 1,
          item_name: "Bleach",
          price: "15.00",
          stock: 5,
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [],
      [{ id: 10, item_name: "Bleach", deleted_at: null }],
    ]);
    const invRes = await invokeHandler(
      makeTrashHandlers(invSql, trackingAudit).restoreTrashItem,
      { shopId: 1, params: { entityType: "inventory", id: "10" } }
    );
    assert.equal(invRes.statusCode, 200);
    assert.equal(auditEvents[0].action, ACTIONS.inventory.restore);

    // Services conflict 409
    const svcSql = createMockSql([
      [
        {
          id: 20,
          shop_id: 1,
          service_name: "Wash",
          price: "100.00",
          freebies: [],
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [{ 1: 1 }],
    ]);
    const svcRes = await invokeHandler(
      makeTrashHandlers(svcSql, trackingAudit).restoreTrashItem,
      { shopId: 1, params: { entityType: "services", id: "20" } }
    );
    assert.equal(svcRes.statusCode, 409);

    // Payment method restore success
    const pmSql = createMockSql([
      [
        {
          id: 30,
          shop_id: 1,
          code: "MAYA",
          label: "Maya",
          icon: "QrCode",
          is_active: true,
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [],
      [{ id: 30, code: "MAYA", deleted_at: null }],
    ]);
    const pmRes = await invokeHandler(
      makeTrashHandlers(pmSql, trackingAudit).restoreTrashItem,
      { shopId: 1, params: { entityType: "payment_methods", id: "30" } }
    );
    assert.equal(pmRes.statusCode, 200);
    assert.equal(auditEvents[1].action, ACTIONS.paymentMethod.restore);
  });

  test("restores expenses and expense_categories and detects 409 uniqueness conflicts", async () => {
    const auditEvents = [];
    const trackingAudit = (req, event) => {
      auditEvents.push(event);
      return mockAuditQuery(req, event);
    };

    // expense_categories restore success
    const catSql = createMockSql([
      [
        {
          id: 40,
          shop_id: 1,
          code: "rent",
          name: "Rent",
          is_active: true,
          delete_reason: "Mistake",
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [],
      [{ id: 40, code: "rent", name: "Rent", deleted_at: null }],
    ]);
    const catRes = await invokeHandler(
      makeTrashHandlers(catSql, trackingAudit).restoreTrashItem,
      { shopId: 1, params: { entityType: "expense_categories", id: "40" } }
    );
    assert.equal(catRes.statusCode, 200);
    assert.equal(auditEvents[0].action, ACTIONS.expenseCategory.restore);

    // expense_categories conflict 409
    const catConflictSql = createMockSql([
      [
        {
          id: 41,
          shop_id: 1,
          code: "rent",
          name: "Rent",
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [{ 1: 1 }],
    ]);
    const catConflictRes = await invokeHandler(
      makeTrashHandlers(catConflictSql, trackingAudit).restoreTrashItem,
      { shopId: 1, params: { entityType: "expense_categories", id: "41" } }
    );
    assert.equal(catConflictRes.statusCode, 409);

    // expenses restore success (manual, no import_hash)
    const expSql = createMockSql([
      [
        {
          id: 50,
          shop_id: 1,
          expense_date: "2026-04-12",
          category_id: 40,
          category_name: "Rent",
          amount: "5000.00",
          notes: "April rent",
          is_adjustment: false,
          source: "manual",
          import_hash: null,
          delete_reason: null,
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [
        {
          id: 50,
          expense_date: "2026-04-12",
          category_name: "Rent",
          amount: "5000.00",
          deleted_at: null,
        },
      ],
    ]);
    const expRes = await invokeHandler(
      makeTrashHandlers(expSql, trackingAudit).restoreTrashItem,
      { shopId: 1, params: { entityType: "expenses", id: "50" } }
    );
    assert.equal(expRes.statusCode, 200);
    assert.equal(auditEvents[1].action, ACTIONS.expense.restore);

    // expenses conflict 409 when import_hash collides with active row
    const expHashConflictSql = createMockSql([
      [
        {
          id: 51,
          shop_id: 1,
          expense_date: "2026-04-12",
          category_name: "Gas",
          amount: "1200.00",
          source: "csv_import",
          import_hash: "abc123hash",
          deleted_at: "2026-12-12T10:00:00.000Z",
        },
      ],
      [{ 1: 1 }],
    ]);
    const expHashConflictRes = await invokeHandler(
      makeTrashHandlers(expHashConflictSql, trackingAudit).restoreTrashItem,
      { shopId: 1, params: { entityType: "expenses", id: "51" } }
    );
    assert.equal(expHashConflictRes.statusCode, 409);
    assert.match(expHashConflictRes.body.message, /import hash/i);
  });
});
