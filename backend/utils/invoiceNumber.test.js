import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  formatInvoiceNumber,
  parseInvoiceSeq,
  allocateInvoice,
  isInvoiceTaken,
  MAX_INVOICE_SEQ,
} from "./invoiceNumber.js";

/**
 * Prefixes a shop can actually be given, for the properties below.
 *
 * Two constraints, both of which the schema default 'INV-' satisfies:
 *
 * - Ends in a non-digit. Without this P2 is simply false: formatInvoiceNumber(1, "A")
 *   is "A0001", and parsing that with prefix "A0" yields 1, because padStart supplied
 *   the zero the second prefix then eats. A prefix ending in a non-digit leaves a
 *   remainder that cannot be all digits under any other prefix, so it disappears.
 * - Survives trim(). parseInvoiceSeq trims its input first — the number is typed by
 *   hand on the offline page — so a prefix with edge whitespace could never match the
 *   string it had just produced.
 */
const prefixArb = fc
  .string({ minLength: 1, maxLength: 10 })
  .filter((s) => s.trim() === s && !/\d$/.test(s));

describe("formatInvoiceNumber", () => {
  test("pads to seven digits", () => {
    assert.equal(formatInvoiceNumber(1), "INV-0000001");
    assert.equal(formatInvoiceNumber(87), "INV-0000087");
    assert.equal(formatInvoiceNumber(8559), "INV-0008559");
    assert.equal(formatInvoiceNumber(9999), "INV-0009999");
    assert.equal(formatInvoiceNumber(10000), "INV-0010000");
    assert.equal(formatInvoiceNumber(9999999), "INV-9999999");
  });

  test("keeps growing past the pad width rather than wrapping", () => {
    // Past 9,999,999 the number simply grows to 8+ digits rather than wrapping.
    assert.equal(formatInvoiceNumber(10000000), "INV-10000000");
  });
});

describe("parseInvoiceSeq", () => {
  test("round-trips with formatInvoiceNumber", () => {
    for (const seq of [1, 42, 9999, 10000, 12345, 9999999, 10000000]) {
      assert.equal(parseInvoiceSeq(formatInvoiceNumber(seq)), seq);
    }
  });

  test("returns null for numbers exceeding Postgres INT max", () => {
    assert.equal(parseInvoiceSeq(`INV-${MAX_INVOICE_SEQ}`), MAX_INVOICE_SEQ);
    assert.equal(parseInvoiceSeq(`INV-${MAX_INVOICE_SEQ + 1}`), null);
    assert.equal(parseInvoiceSeq("INV-999999999999"), null);
  });

  test("tolerates surrounding whitespace, since the number is typed by hand", () => {
    assert.equal(parseInvoiceSeq("  INV-0042  "), 42);
  });

  test("returns null — never NaN — for anything that is not INV-<digits>", () => {
    // NaN is the failure that mattered: it used to flow into Math.max and turn the
    // whole next-invoice calculation into NaN.
    for (const junk of ["", "INV-", "INV-12a", "0087", "inv-0087", "INV-00-87"]) {
      assert.equal(parseInvoiceSeq(junk), null, junk);
    }
  });

  test("returns null for non-strings", () => {
    for (const junk of [undefined, null, 87, {}, []]) {
      assert.equal(parseInvoiceSeq(junk), null, `${junk}`);
    }
  });

  test("is prefix-sensitive: a number formatted under one prefix does not parse under another", () => {
    // A shop that edits its prefix must not be able to read another shop's series.
    assert.equal(parseInvoiceSeq("INV-0087", "SPN-"), null);
    assert.equal(parseInvoiceSeq("SPN-0087", "INV-"), null);
  });
});

// ─────────────────────────── Properties ───────────────────────────
//
// The pure half of per-shop invoice allocation. Everything else in this ticket is
// I/O against the database and is covered by the two-shop integration matrix.

describe("invoice number properties", () => {
  test("P1: format and parse round-trip under any prefix", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10_000_000 }), prefixArb, (n, prefix) => {
        assert.equal(parseInvoiceSeq(formatInvoiceNumber(n, prefix), prefix), n);
      })
    );
  });

  test("P2: parsing is prefix-sensitive", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000_000 }),
        prefixArb,
        prefixArb,
        (n, a, b) => {
          fc.pre(a !== b);
          assert.equal(parseInvoiceSeq(formatInvoiceNumber(n, a), b), null);
        }
      )
    );
  });

  test("P3: unparseable input is never NaN and parsed sequences fit Postgres INT", () => {
    // Restates a guarantee the old signature already held — invoiceNumber.js
    // documents the parseInt bug that made it necessary — because the signature
    // changed and the guarantee has to survive the change.
    fc.assert(
      fc.property(fc.string(), prefixArb, (junk, prefix) => {
        const result = parseInvoiceSeq(junk, prefix);
        assert.ok(
          result === null ||
            (Number.isInteger(result) && result >= 0 && result <= MAX_INVOICE_SEQ),
          `got ${result} for ${JSON.stringify(junk)}`
        );
      })
    );
  });
});

describe("isInvoiceTaken", () => {
  test("checks both invoice_number and invoice_seq when seq is provided", async () => {
    let capturedQuery = "";
    let capturedParams = [];
    const fakeSql = async (strings, ...values) => {
      capturedQuery = strings.join("?");
      capturedParams = values;
      return [{ "?column?": 1 }];
    };

    const taken = await isInvoiceTaken(fakeSql, 1, "INV-0008558", 8558);
    assert.equal(taken, true);
    assert.match(capturedQuery, /invoice_seq = \?/);
    assert.match(capturedQuery, /open_sales[\s\S]*deleted_at IS NULL/i);
    assert.match(capturedQuery, /closed_sales[\s\S]*deleted_at IS NULL/i);
    assert.deepEqual(capturedParams, [1, "INV-0008558", 8558, 1, "INV-0008558", 8558]);
  });

  test("checks only invoice_number on active rows when seq is null", async () => {
    let capturedQuery = "";
    let capturedParams = [];
    const fakeSql = async (strings, ...values) => {
      capturedQuery = strings.join("?");
      capturedParams = values;
      return [];
    };

    const taken = await isInvoiceTaken(fakeSql, 2, "CUSTOM-ABC", null);
    assert.equal(taken, false);
    assert.doesNotMatch(capturedQuery, /invoice_seq/);
    assert.match(capturedQuery, /open_sales[\s\S]*deleted_at IS NULL/i);
    assert.match(capturedQuery, /closed_sales[\s\S]*deleted_at IS NULL/i);
    assert.deepEqual(capturedParams, [2, "CUSTOM-ABC", 2, "CUSTOM-ABC"]);
  });
});

describe("allocateInvoice", () => {
  test("scans only active (non-deleted) open_sales and closed_sales rows", async () => {
    let capturedQuery = "";
    let capturedParams = [];
    const fakeSql = async (strings, ...values) => {
      capturedQuery = strings.join("?");
      capturedParams = values;
      return [{ invoice_prefix: "SPN-", next_seq: 43 }];
    };

    const allocated = await allocateInvoice(fakeSql, 5);
    assert.deepEqual(allocated, {
      seq: 43,
      invoice: "SPN-0000043",
      prefix: "SPN-",
    });
    assert.deepEqual(capturedParams, [5]);
    assert.match(capturedQuery, /FROM open_sales\s+WHERE shop_id = s\.id AND deleted_at IS NULL/i);
    assert.match(capturedQuery, /FROM closed_sales\s+WHERE shop_id = s\.id AND deleted_at IS NULL/i);
  });

  test("throws when the shop does not exist", async () => {
    const fakeSql = async () => [];
    await assert.rejects(() => allocateInvoice(fakeSql, 999), /No shop 999/);
  });
});
