import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  DELETE_REASON_MAX,
  normalizeDeleteReason,
  parseRestockFlag,
  computeSaleTotal,
  buildSaleDeleteAuditChanges,
} from "./softDelete.js";

describe("normalizeDeleteReason", () => {
  test("returns null for absent, null, empty, or whitespace-only values", () => {
    for (const body of [
      undefined,
      null,
      {},
      { reason: undefined },
      { reason: null },
      { reason: "" },
      { reason: "   \t\n  " },
      { delete_reason: "" },
      { delete_reason: "   " },
    ]) {
      assert.equal(normalizeDeleteReason(body), null);
    }
  });

  test("accepts reason or delete_reason fallback and trims surrounding whitespace", () => {
    assert.equal(normalizeDeleteReason({ reason: "  duplicate entry  " }), "duplicate entry");
    assert.equal(normalizeDeleteReason({ delete_reason: "  cancelled  " }), "cancelled");
    assert.equal(
      normalizeDeleteReason({ reason: "primary", delete_reason: "fallback" }),
      "primary"
    );
  });

  test("rejects non-string reasons with 400", () => {
    for (const bad of [123, true, {}, []]) {
      assert.throws(
        () => normalizeDeleteReason({ reason: bad }),
        (err) => err?.status === 400
      );
    }
  });

  test("accepts 255 characters and rejects 256+ characters with 400", () => {
    const exact = "x".repeat(DELETE_REASON_MAX);
    assert.equal(normalizeDeleteReason({ reason: `  ${exact}  ` }), exact);

    const tooLong = "x".repeat(DELETE_REASON_MAX + 1);
    assert.throws(
      () => normalizeDeleteReason({ reason: tooLong }),
      (err) => err?.status === 400
    );
  });

  test("P1: trimmed strings up to 255 chars round-trip cleanly or collapse to null", () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const trimmed = raw.trim();
        if (trimmed.length > DELETE_REASON_MAX) {
          assert.throws(
            () => normalizeDeleteReason({ reason: raw }),
            (err) => err?.status === 400
          );
        } else {
          assert.equal(
            normalizeDeleteReason({ reason: raw }),
            trimmed.length === 0 ? null : trimmed
          );
        }
      }),
      { numRuns: 300 }
    );
  });
});

describe("parseRestockFlag", () => {
  test("returns true only for literal boolean true", () => {
    assert.equal(parseRestockFlag({ restock: true }), true);

    for (const body of [
      undefined,
      null,
      {},
      { restock: false },
      { restock: "true" },
      { restock: "false" },
      { restock: 1 },
      { restock: 0 },
      { restock: null },
    ]) {
      assert.equal(parseRestockFlag(body), false);
    }
  });
});

describe("buildSaleDeleteAuditChanges", () => {
  test("captures full items snapshot, total, customer_name, delete_reason, and restocked_on_delete", () => {
    const items = [
      { type: "service", service_name: "Wash", price: "120.00", qty: 2 },
      { type: "item", item_name: "Bleach", price: 15.5, qty: 3 },
    ];
    const sale = {
      id: 42,
      invoice_number: "INV-0000042",
      customer_name: "Maria",
      items,
    };

    const changes = buildSaleDeleteAuditChanges(sale, {
      deleteReason: "Wrong order",
      restockedOnDelete: true,
    });

    assert.deepEqual(changes, {
      invoice_number: "INV-0000042",
      line_count: 2,
      total: 286.5,
      items,
      customer_name: "Maria",
      delete_reason: "Wrong order",
      restocked_on_delete: true,
    });
  });

  test("includes paid_using and paid_at for closed sales", () => {
    const paidAt = "2026-12-12T08:00:00.000Z";
    const items = [{ type: "item", item_name: "Soap", price: 20, qty: 1 }];
    const changes = buildSaleDeleteAuditChanges(
      {
        invoice_number: "INV-0000099",
        customer_name: null,
        items,
        paid_using: "cash",
        paid_at: paidAt,
      },
      { deleteReason: null, restockedOnDelete: false }
    );

    assert.deepEqual(changes, {
      invoice_number: "INV-0000099",
      line_count: 1,
      total: 20,
      items,
      customer_name: null,
      delete_reason: null,
      restocked_on_delete: false,
      paid_using: "cash",
      paid_at: paidAt,
    });
  });

  test("computeSaleTotal rounds to centavos cleanly", () => {
    assert.equal(
      computeSaleTotal([
        { price: 0.1, qty: 1 },
        { price: 0.2, qty: 1 },
      ]),
      0.3
    );
  });
});
