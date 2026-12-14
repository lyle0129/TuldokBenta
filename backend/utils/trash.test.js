import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  TRASH_ENTITY_TYPES,
  DEFAULT_TRASH_LIMIT,
  MAX_TRASH_LIMIT,
  parseEntityTypeParam,
  parseTrashIdParam,
  parseTrashQuery,
  normalizeTrashRow,
  findStockShortages,
  formatStockShortageMessage,
  conflictError,
  notFoundError,
  toRestoreErrorResponse,
} from "./trash.js";

describe("parseEntityTypeParam", () => {
  test("accepts all 7 canonical entity types", () => {
    for (const type of TRASH_ENTITY_TYPES) {
      assert.equal(parseEntityTypeParam(type), type);
      assert.equal(parseEntityTypeParam(`  ${type}  `), type);
    }
  });

  test("rejects unknown or non-string entity types with 400", () => {
    for (const bad of ["", "all", "open_sale", "expense", "unknown_table", "users", null, 123]) {
      assert.throws(
        () => parseEntityTypeParam(bad),
        (err) => err.status === 400
      );
    }
  });

  test("P1: any string outside TRASH_ENTITY_TYPES throws 400", () => {
    fc.assert(
      fc.property(
        fc.string().filter((s) => !TRASH_ENTITY_TYPES.includes(s.trim())),
        (bad) => {
          assert.throws(
            () => parseEntityTypeParam(bad),
            (err) => err.status === 400
          );
        }
      )
    );
  });
});

describe("parseTrashIdParam", () => {
  test("parses positive integers and returns null for invalid ids", () => {
    assert.equal(parseTrashIdParam("1"), 1);
    assert.equal(parseTrashIdParam("42"), 42);
    assert.equal(parseTrashIdParam(7), 7);

    for (const bad of ["0", "-1", "1.5", "abc", "12abc", "", null, undefined]) {
      assert.equal(parseTrashIdParam(bad), null);
    }
  });

  test("P2: arbitrary positive safe integers round-trip cleanly", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000_000 }), (id) => {
        assert.equal(parseTrashIdParam(String(id)), id);
      })
    );
  });
});

describe("parseTrashQuery", () => {
  test("applies defaults when params are omitted or blank", () => {
    assert.deepEqual(parseTrashQuery({}), {
      type: "all",
      limit: DEFAULT_TRASH_LIMIT,
      offset: 0,
    });
    assert.deepEqual(parseTrashQuery({ type: "", limit: " ", offset: "" }), {
      type: "all",
      limit: DEFAULT_TRASH_LIMIT,
      offset: 0,
    });
  });

  test("maps canonical types and singular aliases", () => {
    assert.equal(parseTrashQuery({ type: "all" }).type, "all");
    assert.equal(parseTrashQuery({ type: "open_sales" }).type, "open_sales");
    assert.equal(parseTrashQuery({ type: "open_sale" }).type, "open_sales");
    assert.equal(parseTrashQuery({ type: "closed_sale" }).type, "closed_sales");
    assert.equal(parseTrashQuery({ type: "service" }).type, "services");
    assert.equal(parseTrashQuery({ type: "payment_method" }).type, "payment_methods");
    assert.equal(parseTrashQuery({ type: "inventory" }).type, "inventory");
    assert.equal(parseTrashQuery({ type: "expenses" }).type, "expenses");
    assert.equal(parseTrashQuery({ type: "expense" }).type, "expenses");
    assert.equal(parseTrashQuery({ type: "expense_categories" }).type, "expense_categories");
    assert.equal(parseTrashQuery({ type: "expense_category" }).type, "expense_categories");
  });

  test("rejects unknown type filters with 400", () => {
    for (const bad of ["unknown_table", "users", "shops", "unknown"]) {
      assert.throws(
        () => parseTrashQuery({ type: bad }),
        (err) => err.status === 400
      );
    }
  });

  test("clamps limit at MAX_TRASH_LIMIT and rejects invalid limit/offset with 400", () => {
    assert.deepEqual(parseTrashQuery({ limit: "250", offset: "10" }), {
      type: "all",
      limit: MAX_TRASH_LIMIT,
      offset: 10,
    });

    for (const badLimit of ["0", "-5", "1.5", "abc"]) {
      assert.throws(
        () => parseTrashQuery({ limit: badLimit }),
        (err) => err.status === 400
      );
    }

    for (const badOffset of ["-1", "1.5", "abc"]) {
      assert.throws(
        () => parseTrashQuery({ offset: badOffset }),
        (err) => err.status === 400
      );
    }
  });

  test("P3: valid positive limit and non-negative offset stay within [1, 100] and [0, inf)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5000 }),
        fc.integer({ min: 0, max: 5000 }),
        (limit, offset) => {
          const parsed = parseTrashQuery({
            limit: String(limit),
            offset: String(offset),
          });
          assert.equal(parsed.limit, Math.min(limit, MAX_TRASH_LIMIT));
          assert.equal(parsed.offset, offset);
        }
      )
    );
  });
});

describe("normalizeTrashRow", () => {
  const baseAudit = {
    deleted_at: "2026-12-12T10:00:00.000Z",
    deleted_by: 3,
    deleted_by_username: "manager_ana",
    delete_reason: "Entered by mistake",
  };

  test("normalizes open_sales rows", () => {
    const item = normalizeTrashRow({
      entity_type: "open_sales",
      id: 11,
      ...baseAudit,
      row_data: {
        invoice_number: "INV-0012",
        customer_name: "Juan",
        created_at: "2026-12-12T08:00:00.000Z",
        items: [
          { type: "service", service_name: "Wash", price: "120.00", qty: 1 },
          { type: "item", item_name: "Bleach", price: 15.5, qty: 2 },
        ],
      },
    });

    assert.equal(item.entity_type, "open_sales");
    assert.equal(item.id, 11);
    assert.equal(item.label, "INV-0012");
    assert.equal(item.deleted_by, 3);
    assert.equal(item.deleted_by_username, "manager_ana");
    assert.equal(item.delete_reason, "Entered by mistake");
    assert.match(item.summary, /2 items/);
    assert.match(item.summary, /151\.00/);
    assert.match(item.summary, /Juan/);
    assert.deepEqual(item.metadata, {
      items: [
        { type: "service", service_name: "Wash", price: "120.00", qty: 1 },
        { type: "item", item_name: "Bleach", price: 15.5, qty: 2 },
      ],
      customer_name: "Juan",
      total: 151,
      created_at: "2026-12-12T08:00:00.000Z",
    });
  });

  test("normalizes closed_sales rows including restocked_on_delete", () => {
    const item = normalizeTrashRow({
      entity_type: "closed_sales",
      id: 12,
      ...baseAudit,
      row_data: {
        invoice_number: "INV-0013",
        customer_name: null,
        paid_using: "GCASH",
        paid_at: "2026-12-12T09:00:00.000Z",
        created_at: "2026-12-12T08:30:00.000Z",
        restocked_on_delete: true,
        items: [{ type: "item", item_name: "Fabcon", price: 20, qty: 1 }],
      },
    });

    assert.equal(item.entity_type, "closed_sales");
    assert.equal(item.label, "INV-0013");
    assert.match(item.summary, /1 item/);
    assert.match(item.summary, /GCASH/);
    assert.match(item.summary, /Restocked/);
    assert.equal(item.metadata.restocked_on_delete, true);
    assert.equal(item.metadata.paid_using, "GCASH");
    assert.equal(item.metadata.total, 20);
  });

  test("normalizes inventory, services, and payment_methods rows", () => {
    const inv = normalizeTrashRow({
      entity_type: "inventory",
      id: 21,
      ...baseAudit,
      row_data: {
        item_name: "Detergent",
        price: "25.50",
        stock: 14,
        item_classification: "Soap",
      },
    });
    assert.equal(inv.label, "Detergent");
    assert.deepEqual(inv.metadata, {
      price: 25.5,
      stock: 14,
      item_classification: "Soap",
    });

    const svc = normalizeTrashRow({
      entity_type: "services",
      id: 31,
      ...baseAudit,
      row_data: {
        service_name: "Full Wash",
        price: "180.00",
        freebies: [{ item_name: "Plastic", qty: 1 }],
      },
    });
    assert.equal(svc.label, "Full Wash");
    assert.match(svc.summary, /1 freebie/);
    assert.deepEqual(svc.metadata, {
      price: 180,
      freebies: [{ item_name: "Plastic", qty: 1 }],
    });

    const pm = normalizeTrashRow({
      entity_type: "payment_methods",
      id: 41,
      ...baseAudit,
      row_data: {
        code: "MAYA",
        label: "Maya QR",
        icon: "QrCode",
        is_active: false,
      },
    });
    assert.equal(pm.label, "Maya QR (MAYA)");
    assert.match(pm.summary, /MAYA/);
    assert.match(pm.summary, /Inactive/);
    assert.deepEqual(pm.metadata, {
      code: "MAYA",
      label: "Maya QR",
      icon: "QrCode",
      is_active: false,
    });
  });

  test("normalizes expenses and expense_categories rows", () => {
    const exp = normalizeTrashRow({
      entity_type: "expenses",
      id: 51,
      ...baseAudit,
      row_data: {
        expense_date: "2026-04-10",
        category_id: 3,
        category_name: "Electricity",
        amount: "-450.00",
        notes: "Wrong encoding",
        is_adjustment: true,
        source: "csv_import",
      },
    });
    assert.equal(exp.entity_type, "expenses");
    assert.equal(exp.label, "Electricity (2026-04-10)");
    assert.match(exp.summary, /-₱450\.00/);
    assert.match(exp.summary, /Adjustment/);
    assert.match(exp.summary, /Wrong encoding/);
    assert.deepEqual(exp.metadata, {
      expense_date: "2026-04-10",
      category_id: 3,
      category_name: "Electricity",
      amount: -450,
      notes: "Wrong encoding",
      is_adjustment: true,
      source: "csv_import",
    });

    const cat = normalizeTrashRow({
      entity_type: "expense_categories",
      id: 61,
      ...baseAudit,
      row_data: {
        code: "gas",
        name: "Gas",
        is_active: true,
      },
    });
    assert.equal(cat.entity_type, "expense_categories");
    assert.equal(cat.label, "Gas (gas)");
    assert.match(cat.summary, /gas/);
    assert.match(cat.summary, /Active/);
    assert.deepEqual(cat.metadata, {
      code: "gas",
      name: "Gas",
      is_active: true,
    });
  });
});

describe("findStockShortages & formatStockShortageMessage", () => {
  test("detects missing and insufficient inventory items", () => {
    const deltas = new Map([
      ["Bleach", -3],
      ["Fabcon", -2],
      ["Hanger", -1],
    ]);
    const stockRows = [
      { item_name: "Bleach", stock: 1 },
      { item_name: "Hanger", stock: 5 },
    ];

    const shortages = findStockShortages(deltas, stockRows);
    assert.deepEqual(shortages, [
      { item_name: "Bleach", needed: 3, available: 1, reason: "insufficient_stock" },
      { item_name: "Fabcon", needed: 2, available: 0, reason: "not_found" },
    ]);

    const message = formatStockShortageMessage(shortages);
    assert.match(message, /Bleach/);
    assert.match(message, /Fabcon/);
  });

  test("P4: zero shortages whenever every negative delta is covered by active stock", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            name: fc.string({ minLength: 1, maxLength: 15 }),
            needed: fc.integer({ min: 1, max: 50 }),
            extra: fc.integer({ min: 0, max: 50 }),
          }),
          { maxLength: 10 }
        ),
        (entries) => {
          const unique = new Map();
          for (const e of entries) unique.set(e.name, e);
          const deltas = new Map([...unique.values()].map((e) => [e.name, -e.needed]));
          const rows = [...unique.values()].map((e) => ({
            item_name: e.name,
            stock: e.needed + e.extra,
          }));
          assert.deepEqual(findStockShortages(deltas, rows), []);
        }
      )
    );
  });
});

describe("toRestoreErrorResponse", () => {
  test("maps 400/404/409, PG 23514, PG 23505, and unexpected errors", () => {
    assert.deepEqual(toRestoreErrorResponse(notFoundError("Nope")), {
      status: 404,
      body: { message: "Nope" },
    });

    assert.deepEqual(
      toRestoreErrorResponse(
        conflictError("Shortage", { shortages: [{ item_name: "A", needed: 2, available: 0 }] })
      ),
      {
        status: 409,
        body: {
          message: "Shortage",
          shortages: [{ item_name: "A", needed: 2, available: 0 }],
        },
      }
    );

    const checkErr = Object.assign(new Error("check"), { code: "23514" });
    assert.equal(toRestoreErrorResponse(checkErr).status, 409);

    const uniqueErr = Object.assign(new Error("dup"), { code: "23505" });
    assert.equal(toRestoreErrorResponse(uniqueErr).status, 409);

    assert.deepEqual(toRestoreErrorResponse(new Error("boom")), {
      status: 500,
      body: { message: "Internal Server Error" },
    });
  });
});
