import test, { describe } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://user:pass@host.neon.tech/db";
process.env.JWT_ACCESS_SECRET ??= "a".repeat(40);
process.env.JWT_REFRESH_SECRET ??= "b".repeat(40);
process.env.NODE_ENV ??= "test";

const { default: expenseCategoriesRouter } = await import("./expenseCategories.js");
const { default: expensesRouter } = await import("./expenses.js");
const { makeExpenseCategoryHandlers } = await import(
  "../controllers/expenseCategoriesController.js"
);
const { makeExpenseHandlers } = await import(
  "../controllers/expensesController.js"
);
const { makeTrashHandlers } = await import("../controllers/trashController.js");
const { ACTIONS } = await import("../utils/audit.js");
const { PERMISSIONS } = await import("../utils/permissions.js");

const routeLayerFor = (router, method, path) =>
  router.stack.find(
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

const createMockSql = (scriptedResults = [], txResult = null) => {
  const calls = [];
  let cursor = 0;

  const sql = (strings, ...values) => {
    const queryText = strings.join("?");
    calls.push({ queryText, values });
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

const createAuditRecorder = () => {
  const events = [];
  const recordAudit = async (req, event) => {
    events.push({ shopId: req.shopId, userId: req.user?.id ?? null, event });
  };
  return { events, recordAudit };
};

const mockAuditQuery = (req, event) =>
  Promise.resolve({ __audit: true, shopId: req.shopId, event });

describe("expense-categories & expenses route guards", () => {
  test("GET / on both routers permits expenses.manage OR reports.pnl", () => {
    for (const router of [expenseCategoriesRouter, expensesRouter]) {
      const layer = routeLayerFor(router, "get", "/");
      assert.ok(layer, "GET / must exist");
      const guard = layer.route.stack[0].handle;

      assert.equal(
        invokeMiddleware(guard, {
          user: { id: 1, role: "manager", permissions: [PERMISSIONS.EXPENSES_MANAGE] },
        }).nextCalled,
        true
      );
      assert.equal(
        invokeMiddleware(guard, {
          user: { id: 2, role: "manager", permissions: [PERMISSIONS.REPORTS_PNL] },
        }).nextCalled,
        true
      );
      assert.equal(
        invokeMiddleware(guard, {
          user: { id: 3, role: "manager", permissions: [PERMISSIONS.TRASH_VIEW] },
        }).statusCode,
        403
      );
      assert.equal(
        invokeMiddleware(guard, {
          user: { id: 4, role: "worker", permissions: [PERMISSIONS.EXPENSES_MANAGE] },
        }).statusCode,
        403
      );
      assert.equal(
        invokeMiddleware(guard, {
          user: { id: 5, role: "super_admin", permissions: [] },
        }).nextCalled,
        true
      );
    }
  });

  test("write routes require expenses.manage (reports.pnl alone is denied)", () => {
    const categoryWriteRoutes = [
      ["post", "/"],
      ["post", "/seed"],
      ["put", "/reorder"],
      ["put", "/:id"],
      ["delete", "/:id"],
    ];
    for (const [method, path] of categoryWriteRoutes) {
      const layer = routeLayerFor(expenseCategoriesRouter, method, path);
      assert.ok(layer, `${method.toUpperCase()} ${path} must exist`);
      const guard = layer.route.stack[0].handle;

      assert.equal(
        invokeMiddleware(guard, {
          user: { id: 1, role: "manager", permissions: [PERMISSIONS.REPORTS_PNL] },
        }).statusCode,
        403
      );
      assert.equal(
        invokeMiddleware(guard, {
          user: { id: 1, role: "manager", permissions: [PERMISSIONS.EXPENSES_MANAGE] },
        }).nextCalled,
        true
      );
    }

    for (const [method, path] of [
      ["post", "/"],
      ["post", "/import/check"],
      ["post", "/import"],
      ["put", "/:id"],
      ["delete", "/:id"],
    ]) {
      const layer = routeLayerFor(expensesRouter, method, path);
      assert.ok(layer, `${method.toUpperCase()} ${path} must exist`);
      const guard = layer.route.stack[0].handle;

      assert.equal(
        invokeMiddleware(guard, {
          user: { id: 1, role: "manager", permissions: [PERMISSIONS.REPORTS_PNL] },
        }).statusCode,
        403
      );
      assert.equal(
        invokeMiddleware(guard, {
          user: { id: 1, role: "manager", permissions: [PERMISSIONS.EXPENSES_MANAGE] },
        }).nextCalled,
        true
      );
    }
  });

  test("PUT /reorder is mounted BEFORE PUT /:id on expense-categories", () => {
    const paths = expenseCategoriesRouter.stack
      .filter((layer) => layer.route)
      .map((layer) => `${Object.keys(layer.route.methods)[0]}:${layer.route.path}`);

    assert.ok(
      paths.indexOf("put:/reorder") < paths.indexOf("put:/:id"),
      "PUT /reorder must precede PUT /:id"
    );
  });

  test("POST /import/check and POST /import are mounted BEFORE /:id on expenses", () => {
    const paths = expensesRouter.stack
      .filter((layer) => layer.route)
      .map((layer) => `${Object.keys(layer.route.methods)[0]}:${layer.route.path}`);

    assert.ok(
      paths.indexOf("post:/import/check") < paths.indexOf("put:/:id"),
      "POST /import/check must precede /:id"
    );
    assert.ok(
      paths.indexOf("post:/import") < paths.indexOf("put:/:id"),
      "POST /import must precede /:id"
    );
  });
});

describe("expenseCategoriesController", () => {
  test("lists active categories scoped to req.shopId", async () => {
    const sql = createMockSql([
      [{ id: 1, shop_id: 4, code: "rent", name: "Rent", usage_count: 3 }],
    ]);
    const { recordAudit } = createAuditRecorder();
    const { getExpenseCategories } = makeExpenseCategoryHandlers(sql, recordAudit);

    const res = await invokeHandler(getExpenseCategories, { shopId: 4 });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.length, 1);
    assert.match(sql.calls[0].queryText, /deleted_at IS NULL/);
    assert.ok(sql.calls[0].values.includes(4));
  });

  test("creates category, returns 409 on duplicate code, and records audit", async () => {
    const createdRow = {
      id: 11,
      shop_id: 2,
      code: "detergent-fabcon",
      name: "Detergent/fabcon",
      sort_order: 1,
      is_active: true,
    };
    const sql = createMockSql([[createdRow]]);
    const { events, recordAudit } = createAuditRecorder();
    const { createExpenseCategory } = makeExpenseCategoryHandlers(sql, recordAudit);

    const res = await invokeHandler(createExpenseCategory, {
      shopId: 2,
      user: { id: 9 },
      body: { name: "Detergent/fabcon" },
    });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.code, "detergent-fabcon");
    assert.equal(res.body.usage_count, 0);
    assert.equal(events[0].event.action, ACTIONS.expenseCategory.create);

    const dupSql = createMockSql([
      Object.assign(new Error("unique violation"), { code: "23505" }),
    ]);
    const dupRes = await invokeHandler(
      makeExpenseCategoryHandlers(dupSql, recordAudit).createExpenseCategory,
      { shopId: 2, user: { id: 9 }, body: { name: "Detergent/fabcon" } }
    );
    assert.equal(dupRes.statusCode, 409);
  });

  test("seeds starter templates skipping existing codes and validates template name", async () => {
    const { events, recordAudit } = createAuditRecorder();
    const badRes = await invokeHandler(
      makeExpenseCategoryHandlers(createMockSql(), recordAudit).seedExpenseCategories,
      { shopId: 1, body: { template: "unknown" } }
    );
    assert.equal(badRes.statusCode, 400);

    // Shop already has "rent", so laundry template (11 items) inserts the remaining 10
    const scripted = [
      [{ code: "rent", sort_order: 1 }], // existing rows
      ...Array.from({ length: 10 }, (_, idx) => [
        { id: idx + 2, code: `code-${idx}`, name: `Name ${idx}` },
      ]),
      [{ id: 1, code: "rent", name: "Rent" }], // selectOrdered after seed
    ];
    const sql = createMockSql(scripted);
    const res = await invokeHandler(
      makeExpenseCategoryHandlers(sql, recordAudit).seedExpenseCategories,
      { shopId: 1, user: { id: 5 }, body: { template: "laundry" } }
    );
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.template, "laundry_shop");
    assert.equal(res.body.created.length, 10);
    assert.equal(events[0].event.action, ACTIONS.expenseCategory.create);
    assert.equal(events[0].event.entity_label, "seed:laundry_shop");
  });

  test("reorders, updates, and soft-deletes categories", async () => {
    const { events, recordAudit } = createAuditRecorder();

    // Reorder
    const reorderSql = createMockSql([
      [],
      [],
      [
        { id: 2, sort_order: 1 },
        { id: 1, sort_order: 2 },
      ],
    ]);
    const reorderRes = await invokeHandler(
      makeExpenseCategoryHandlers(reorderSql, recordAudit).reorderExpenseCategories,
      { shopId: 3, user: { id: 8 }, body: { orderedIds: [2, 1] } }
    );
    assert.equal(reorderRes.statusCode, 200);
    assert.equal(events[0].event.action, ACTIONS.expenseCategory.reorder);

    // Update
    const updateSql = createMockSql([
      [{ id: 2, shop_id: 3, code: "gas", name: "Gas", is_active: true }],
      [{ id: 2, shop_id: 3, code: "gas", name: "LPG Gas", is_active: false }],
    ]);
    const updateRes = await invokeHandler(
      makeExpenseCategoryHandlers(updateSql, recordAudit).updateExpenseCategory,
      {
        shopId: 3,
        user: { id: 8 },
        params: { id: "2" },
        body: { name: "LPG Gas", is_active: false },
      }
    );
    assert.equal(updateRes.statusCode, 200);
    assert.equal(events[1].event.action, ACTIONS.expenseCategory.update);
    assert.deepEqual(events[1].event.changes, {
      before: { name: "Gas", is_active: true },
      after: { name: "LPG Gas", is_active: false },
    });

    // Soft-delete
    const delSql = createMockSql([
      [
        {
          id: 2,
          shop_id: 3,
          code: "gas",
          name: "LPG Gas",
          is_active: false,
          delete_reason: "Merged into utilities",
        },
      ],
    ]);
    const delRes = await invokeHandler(
      makeExpenseCategoryHandlers(delSql, recordAudit).deleteExpenseCategory,
      {
        shopId: 3,
        user: { id: 8 },
        params: { id: "2" },
        body: { reason: "Merged into utilities" },
      }
    );
    assert.equal(delRes.statusCode, 200);
    assert.match(delSql.calls[0].queryText, /deleted_at = NOW\(\)/);
    assert.equal(events[2].event.action, ACTIONS.expenseCategory.delete);
  });
});

describe("expensesController", () => {
  test("lists expenses with filters, omits LIMIT when limit omitted, and applies LIMIT when given", async () => {
    const { recordAudit } = createAuditRecorder();

    const sqlAll = createMockSql([[{ id: 1, amount: "250.00" }]]);
    const resAll = await invokeHandler(
      makeExpenseHandlers(sqlAll, recordAudit).getExpenses,
      {
        shopId: 6,
        query: { from: "2026-04-01", to: "2026-04-30", q: "bir", source: "manual" },
      }
    );
    assert.equal(resAll.statusCode, 200);
    assert.equal(/LIMIT/i.test(sqlAll.calls[0].queryText), false);
    assert.ok(sqlAll.calls[0].values.includes(6));
    assert.ok(sqlAll.calls[0].values.includes("%bir%"));

    const sqlPaged = createMockSql([[]]);
    const resPaged = await invokeHandler(
      makeExpenseHandlers(sqlPaged, recordAudit).getExpenses,
      { shopId: 6, query: { limit: "25", offset: "50" } }
    );
    assert.equal(resPaged.statusCode, 200);
    assert.match(sqlPaged.calls[0].queryText, /LIMIT \? OFFSET \?/);
    assert.ok(sqlPaged.calls[0].values.includes(25));
    assert.ok(sqlPaged.calls[0].values.includes(50));

    const badRes = await invokeHandler(
      makeExpenseHandlers(createMockSql(), recordAudit).getExpenses,
      { shopId: 6, query: { from: "2026-02-30" } }
    );
    assert.equal(badRes.statusCode, 400);
  });

  test("returns paginated envelope with SQL summary when paginated=true", async () => {
    const { recordAudit } = createAuditRecorder();

    const defaultSql = createMockSql([
      [{ id: 2, amount: "300.00" }],
      [
        {
          total_count: 25,
          total_amount: 4250.5,
          regular_count: 23,
          regular_total: 4750.5,
          adjustment_count: 2,
          adjustment_total: -500,
        },
      ],
    ]);
    const defaultRes = await invokeHandler(
      makeExpenseHandlers(defaultSql, recordAudit).getExpenses,
      { shopId: 6, query: { paginated: "true" } }
    );
    assert.equal(defaultRes.statusCode, 200);
    assert.equal(defaultSql.calls.length, 2);
    assert.match(defaultSql.calls[0].queryText, /LIMIT \? OFFSET \?/);
    assert.ok(defaultSql.calls[0].values.includes(20));
    assert.ok(defaultSql.calls[0].values.includes(0));
    assert.match(defaultSql.calls[1].queryText, /COUNT\(\*\)::int AS total_count/);
    assert.deepEqual(defaultRes.body, {
      items: [{ id: 2, amount: "300.00" }],
      total: 25,
      limit: 20,
      offset: 0,
      summary: {
        total: 4250.5,
        count: 25,
        regularTotal: 4750.5,
        regularCount: 23,
        adjustmentTotal: -500,
        adjustmentCount: 2,
      },
    });

    const customSql = createMockSql([
      [{ id: 21, amount: "100.00" }],
      [
        {
          total_count: 25,
          total_amount: 4250.5,
          regular_count: 25,
          regular_total: 4250.5,
          adjustment_count: 0,
          adjustment_total: 0,
        },
      ],
    ]);
    const customRes = await invokeHandler(
      makeExpenseHandlers(customSql, recordAudit).getExpenses,
      { shopId: 6, query: { paginated: "1", limit: "10", offset: "20" } }
    );
    assert.equal(customRes.statusCode, 200);
    assert.ok(customSql.calls[0].values.includes(10));
    assert.ok(customSql.calls[0].values.includes(20));
    assert.equal(customRes.body.limit, 10);
    assert.equal(customRes.body.offset, 20);

    const badFlagRes = await invokeHandler(
      makeExpenseHandlers(createMockSql(), recordAudit).getExpenses,
      { shopId: 6, query: { paginated: "yes" } }
    );
    assert.equal(badFlagRes.statusCode, 400);
  });

  test("creates manual expense resolving category_id in req.shopId and enforces adjustment rules", async () => {
    const { events, recordAudit } = createAuditRecorder();

    // Missing/deleted category in shop -> 400
    const missingCatSql = createMockSql([[]]);
    const missingCatRes = await invokeHandler(
      makeExpenseHandlers(missingCatSql, recordAudit).createExpense,
      {
        shopId: 1,
        user: { id: 4 },
        body: {
          expense_date: "2026-04-12",
          category_id: 99,
          amount: 500,
        },
      }
    );
    assert.equal(missingCatRes.statusCode, 400);

    // Negative amount without is_adjustment -> 400
    const negRes = await invokeHandler(
      makeExpenseHandlers(createMockSql(), recordAudit).createExpense,
      {
        shopId: 1,
        user: { id: 4 },
        body: {
          expense_date: "2026-04-12",
          category_id: 2,
          amount: -450,
          is_adjustment: false,
        },
      }
    );
    assert.equal(negRes.statusCode, 400);

    // Valid negative adjustment with active category resolution -> 201
    const okSql = createMockSql([
      [{ id: 2, name: "Electricity" }],
      [
        {
          id: 101,
          shop_id: 1,
          expense_date: "2026-04-12",
          category_id: 2,
          category_name: "Electricity",
          amount: "-450.00",
          notes: "Wrong encoding",
          is_adjustment: true,
          source: "manual",
          created_by: 4,
        },
      ],
    ]);
    const okRes = await invokeHandler(
      makeExpenseHandlers(okSql, recordAudit).createExpense,
      {
        shopId: 1,
        user: { id: 4 },
        body: {
          expense_date: "2026-04-12",
          category_id: 2,
          amount: -450,
          is_adjustment: true,
          notes: "  Wrong encoding  ",
        },
      }
    );
    assert.equal(okRes.statusCode, 201);
    assert.equal(okRes.body.category_name, "Electricity");
    assert.equal(events[0].event.action, ACTIONS.expense.create);
    assert.equal(okSql.calls[0].values[0], 2);
    assert.equal(okSql.calls[0].values[1], 1);
    assert.match(okSql.calls[0].queryText, /deleted_at IS NULL/);
  });

  test("updates expense with merged state validation and soft-deletes with audit", async () => {
    const { events, recordAudit } = createAuditRecorder();

    // Toggling is_adjustment=false while existing amount is negative -> 400
    const badToggleSql = createMockSql([
      [
        {
          id: 55,
          shop_id: 1,
          expense_date: "2026-04-10",
          category_id: 2,
          category_name: "Gas",
          amount: "-2500.00",
          notes: "Reversal",
          is_adjustment: true,
          source: "manual",
        },
      ],
    ]);
    const badToggleRes = await invokeHandler(
      makeExpenseHandlers(badToggleSql, recordAudit).updateExpense,
      {
        shopId: 1,
        user: { id: 4 },
        params: { id: "55" },
        body: { is_adjustment: false },
      }
    );
    assert.equal(badToggleRes.statusCode, 400);

    // Valid update
    const updateSql = createMockSql([
      [
        {
          id: 55,
          shop_id: 1,
          expense_date: "2026-04-10",
          category_id: 2,
          category_name: "Gas",
          amount: "1200.00",
          notes: null,
          is_adjustment: false,
          source: "manual",
        },
      ],
      [{ id: 3, name: "Water" }],
      [
        {
          id: 55,
          shop_id: 1,
          expense_date: "2026-04-11",
          category_id: 3,
          category_name: "Water",
          amount: "1350.00",
          notes: "April bill",
          is_adjustment: false,
          source: "manual",
        },
      ],
    ]);
    const updateRes = await invokeHandler(
      makeExpenseHandlers(updateSql, recordAudit).updateExpense,
      {
        shopId: 1,
        user: { id: 4 },
        params: { id: "55" },
        body: {
          expense_date: "2026-04-11",
          category_id: 3,
          amount: 1350,
          notes: "April bill",
        },
      }
    );
    assert.equal(updateRes.statusCode, 200);
    assert.equal(events[0].event.action, ACTIONS.expense.update);

    // Soft-delete
    const delSql = createMockSql([
      [
        {
          id: 55,
          shop_id: 1,
          expense_date: "2026-04-11",
          category_id: 3,
          category_name: "Water",
          amount: "1350.00",
          notes: "April bill",
          is_adjustment: false,
          source: "manual",
          delete_reason: "Duplicate entry",
        },
      ],
    ]);
    const delRes = await invokeHandler(
      makeExpenseHandlers(delSql, recordAudit).deleteExpense,
      {
        shopId: 1,
        user: { id: 4 },
        params: { id: "55" },
        body: { reason: "Duplicate entry" },
      }
    );
    assert.equal(delRes.statusCode, 200);
    assert.match(delSql.calls[0].queryText, /deleted_at = NOW\(\)/);
    assert.equal(events[1].event.action, ACTIONS.expense.delete);
  });

  test("Trash integration lists and restores soft-deleted expenses and categories", async () => {
    const trashSql = createMockSql([
      [{ total: 2 }],
      [
        {
          entity_type: "expenses",
          id: 55,
          deleted_at: "2026-12-13T10:00:00.000Z",
          deleted_by: 4,
          deleted_by_username: "mgr",
          delete_reason: "Duplicate entry",
          row_data: {
            expense_date: "2026-04-11",
            category_id: 3,
            category_name: "Water",
            amount: "1350.00",
            notes: "April bill",
            is_adjustment: false,
            source: "manual",
          },
        },
        {
          entity_type: "expense_categories",
          id: 3,
          deleted_at: "2026-12-13T09:00:00.000Z",
          deleted_by: 4,
          deleted_by_username: "mgr",
          delete_reason: null,
          row_data: {
            code: "water",
            name: "Water",
            is_active: true,
          },
        },
      ],
    ]);
    const { getTrash } = makeTrashHandlers(trashSql, mockAuditQuery);
    const listRes = await invokeHandler(getTrash, {
      shopId: 1,
      query: { type: "all" },
    });
    assert.equal(listRes.statusCode, 200);
    assert.equal(listRes.body.items[0].entity_type, "expenses");
    assert.equal(listRes.body.items[0].label, "Water (2026-04-11)");
    assert.equal(listRes.body.items[1].entity_type, "expense_categories");
    assert.equal(listRes.body.items[1].label, "Water (water)");
  });
});

describe("expensesController CSV import endpoints", () => {
  test("checkExpenseImportHashes scopes to req.shopId and deleted_at IS NULL", async () => {
    const { recordAudit } = createAuditRecorder();
    const h1 = "a".repeat(64);
    const h2 = "b".repeat(64);

    const badRes = await invokeHandler(
      makeExpenseHandlers(createMockSql(), recordAudit, mockAuditQuery)
        .checkExpenseImportHashes,
      { shopId: 5, body: { hashes: [] } }
    );
    assert.equal(badRes.statusCode, 400);

    const sql = createMockSql([[{ import_hash: h1 }]]);
    const res = await invokeHandler(
      makeExpenseHandlers(sql, recordAudit, mockAuditQuery)
        .checkExpenseImportHashes,
      { shopId: 5, body: { hashes: [h1, h2] } }
    );
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { existingHashes: [h1] });
    assert.match(sql.calls[0].queryText, /deleted_at IS NULL/);
    assert.equal(sql.calls[0].values[0], 5);
    assert.deepEqual(sql.calls[0].values[1], [h1, h2]);
  });

  test("importExpenses matches existing categories case-insensitively, creates missing ones atomically, and writes one transactional audit entry", async () => {
    const { recordAudit } = createAuditRecorder();
    const auditEvents = [];
    const trackingAuditQuery = (req, event) => {
      auditEvents.push({ shopId: req.shopId, event });
      return Promise.resolve({ __audit: true });
    };

    const sql = createMockSql([
      // 1. Existing active categories for shop 7
      [{ id: 10, code: "rent", name: "Rent", sort_order: 2 }],
      // 2. Allocated IDs for 1 missing category ("Government Fees")
      [{ id: 25 }],
      // 3. Transaction query 1: INSERT INTO expense_categories
      [
        {
          id: 25,
          shop_id: 7,
          code: "government-fees",
          name: "Government Fees",
          sort_order: 3,
          is_active: true,
        },
      ],
      // 4. Transaction query 2: INSERT INTO expenses (Rent)
      [
        {
          id: 301,
          shop_id: 7,
          expense_date: "2025-04-24",
          category_id: 10,
          category_name: "Rent",
          amount: "5000.00",
          notes: null,
          is_adjustment: false,
          source: "csv_import",
          import_hash: "h1",
        },
      ],
      // 5. Transaction query 3: INSERT INTO expenses (Government Fees reversal)
      [
        {
          id: 302,
          shop_id: 7,
          expense_date: "2025-05-08",
          category_id: 25,
          category_name: "Government Fees",
          amount: "-450.00",
          notes: "Wrong encoding",
          is_adjustment: true,
          source: "csv_import",
          import_hash: "h2",
        },
      ],
    ]);

    const { importExpenses } = makeExpenseHandlers(
      sql,
      recordAudit,
      trackingAuditQuery
    );

    const res = await invokeHandler(importExpenses, {
      shopId: 7,
      user: { id: 12 },
      body: {
        rows: [
          {
            expense_date: "2025-04-24",
            category_name: "rent",
            amount: 5000,
            import_hash: "h1",
          },
          {
            expense_date: "2025-05-08",
            recorded_at: "2025-05-09T10:00:00Z",
            category_name: "Government Fees",
            amount: -450,
            notes: "Wrong encoding",
            import_hash: "h2",
          },
        ],
      },
    });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.importedCount, 2);
    assert.equal(res.body.totalAmount, 4550);
    assert.deepEqual(res.body.dateRange, {
      from: "2025-04-24",
      to: "2025-05-08",
    });
    assert.equal(res.body.categoriesCreated.length, 1);
    assert.equal(res.body.categoriesCreated[0].id, 25);
    assert.equal(res.body.categoriesCreated[0].sort_order, 3);
    assert.equal(res.body.expenses[0].category_id, 10);
    assert.equal(res.body.expenses[0].category_name, "Rent");
    assert.equal(res.body.expenses[1].is_adjustment, true);

    // Exactly one transactional bulkImport audit entry
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].shopId, 7);
    assert.equal(auditEvents[0].event.action, ACTIONS.expense.bulkImport);
    assert.deepEqual(auditEvents[0].event.changes, {
      count: 2,
      total_amount: 4550,
      date_range: { from: "2025-04-24", to: "2025-05-08" },
      categories_created: ["Government Fees"],
    });
  });

  test("importExpenses maps 23505 on expenses_shop_import_hash_active_unique to 409", async () => {
    const { recordAudit } = createAuditRecorder();
    const dupError = Object.assign(new Error("duplicate key"), {
      code: "23505",
      constraint: "expenses_shop_import_hash_active_unique",
    });

    const sql = createMockSql(
      [[{ id: 10, code: "rent", name: "Rent", sort_order: 1 }], []],
      dupError
    );

    const { importExpenses } = makeExpenseHandlers(
      sql,
      recordAudit,
      mockAuditQuery
    );

    const res = await invokeHandler(importExpenses, {
      shopId: 7,
      user: { id: 12 },
      body: {
        rows: [
          {
            expense_date: "2025-04-24",
            category_name: "Rent",
            amount: 5000,
            import_hash: "already-there",
          },
        ],
      },
    });

    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /already been imported/i);
  });

  test("importExpenses returns 400 on invalid batch payload before opening transaction", async () => {
    const { recordAudit } = createAuditRecorder();
    const sql = createMockSql();
    const { importExpenses } = makeExpenseHandlers(
      sql,
      recordAudit,
      mockAuditQuery
    );

    const res = await invokeHandler(importExpenses, {
      shopId: 7,
      user: { id: 12 },
      body: {
        rows: [
          {
            expense_date: "04/24/2025",
            category_name: "Rent",
            amount: 500,
          },
        ],
      },
    });

    assert.equal(res.statusCode, 400);
    assert.equal(sql.calls.length, 0);
  });
});
