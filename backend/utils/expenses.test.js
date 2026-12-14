import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  CATEGORY_CODE_MAX,
  MAX_EXPENSE_LIST_LIMIT,
  STARTER_CATEGORY_TEMPLATES,
  resolveStarterTemplate,
  slugifyCategoryCode,
  normalizeCategoryName,
  parsePositiveIntId,
  parseCategoryIdInput,
  parseExpenseDate,
  parseIsAdjustment,
  parseExpenseAmount,
  normalizeExpenseNotes,
  parseExpenseSource,
  assertExpenseCategoryExists,
  parseExpenseListQuery,
  escapeLikePattern,
  toExpenseErrorResponse,
} from "./expenses.js";

describe("slugifyCategoryCode", () => {
  test("normalizes mixed text into lowercase hyphenated codes capped at 60 chars", () => {
    assert.equal(slugifyCategoryCode("Detergent/fabcon"), "detergent-fabcon");
    assert.equal(slugifyCategoryCode("  Taxes & Permits  "), "taxes-permits");
    assert.equal(slugifyCategoryCode("!!!"), "");
    assert.equal(slugifyCategoryCode(null), "");

    const long = "a".repeat(59) + "-extra";
    const slug = slugifyCategoryCode(long);
    assert.ok(slug.length <= CATEGORY_CODE_MAX);
    assert.equal(slug.endsWith("-"), false);
  });

  test("P1: output is always <= 60 chars and strictly lowercase alphanumeric + single hyphens", () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const code = slugifyCategoryCode(raw);
        assert.ok(code.length <= CATEGORY_CODE_MAX);
        if (code.length > 0) {
          assert.match(code, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        }
      }),
      { numRuns: 300 }
    );
  });
});

describe("normalizeCategoryName & resolveStarterTemplate", () => {
  test("validates category name presence and length", () => {
    assert.equal(normalizeCategoryName("  Electricity  "), "Electricity");
    assert.throws(() => normalizeCategoryName(""), (err) => err.status === 400);
    assert.throws(() => normalizeCategoryName("   "), (err) => err.status === 400);
    assert.throws(() => normalizeCategoryName(null), (err) => err.status === 400);
    assert.throws(
      () => normalizeCategoryName("x".repeat(101)),
      (err) => err.status === 400
    );
  });

  test("resolves general and laundry starter templates without duplicates", () => {
    assert.deepEqual(resolveStarterTemplate("general"), {
      key: "general_business",
      names: STARTER_CATEGORY_TEMPLATES.general_business,
    });
    assert.deepEqual(resolveStarterTemplate("laundry_shop"), {
      key: "laundry_shop",
      names: STARTER_CATEGORY_TEMPLATES.laundry_shop,
    });
    assert.equal(STARTER_CATEGORY_TEMPLATES.laundry_shop.length, 11);

    for (const bad of ["", "retail", null, 123]) {
      assert.throws(() => resolveStarterTemplate(bad), (err) => err.status === 400);
    }
  });
});

describe("parseExpenseDate", () => {
  test("accepts valid YYYY-MM-DD dates including leap days", () => {
    assert.equal(parseExpenseDate("2026-04-15"), "2026-04-15");
    assert.equal(parseExpenseDate(" 2024-02-29 "), "2024-02-29");
    assert.equal(parseExpenseDate("2000-02-29"), "2000-02-29");
  });

  test("rejects impossible calendar dates and bad formats with 400", () => {
    for (const bad of [
      "2026-02-30",
      "2025-02-29",
      "2026-04-31",
      "2026-13-01",
      "2026-00-10",
      "2026-01-00",
      "0000-01-01",
      "4/24/2025",
      "2026-4-5",
      "",
      null,
      20260415,
    ]) {
      assert.throws(
        () => parseExpenseDate(bad),
        (err) => err.status === 400,
        `expected 400 for ${String(bad)}`
      );
    }
  });

  test("P2: arbitrary valid UTC calendar dates YYYY-MM-DD always round-trip", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1970, max: 2100 }),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 28 }),
        (y, m, d) => {
          const iso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          assert.equal(parseExpenseDate(iso), iso);
        }
      )
    );
  });
});

describe("parseExpenseAmount & parseIsAdjustment", () => {
  test("enforces > 0 for regular expenses and non-zero for adjustments", () => {
    assert.equal(parseExpenseAmount(125.456), 125.46);
    assert.equal(parseExpenseAmount("500.5"), 500.5);

    for (const bad of [0, -1, "-7398.50", "", "abc", null, undefined, true, NaN, Infinity]) {
      assert.throws(
        () => parseExpenseAmount(bad, { isAdjustment: false }),
        (err) => err.status === 400,
        `expected 400 for ${String(bad)}`
      );
    }

    assert.equal(parseExpenseAmount(-7398.5, { isAdjustment: true }), -7398.5);
    assert.equal(parseExpenseAmount("-450.00", { isAdjustment: true }), -450);
    assert.equal(parseExpenseAmount(250, { isAdjustment: true }), 250);

    for (const badAdj of [0, "0.00", -0.001, "", NaN, null]) {
      assert.throws(
        () => parseExpenseAmount(badAdj, { isAdjustment: true }),
        (err) => err.status === 400
      );
    }
  });

  test("P3: non-adjustment amounts always resolve positive and rounded to 2dp", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 1_000_000, noNaN: true, noDefaultInfinity: true }),
        (val) => {
          const parsed = parseExpenseAmount(val, { isAdjustment: false });
          assert.ok(parsed > 0);
          assert.equal(Number(parsed.toFixed(2)), parsed);
        }
      )
    );
  });

  test("parseIsAdjustment requires boolean when provided", () => {
    assert.equal(parseIsAdjustment(undefined), false);
    assert.equal(parseIsAdjustment(undefined, true), true);
    assert.equal(parseIsAdjustment(true), true);
    assert.equal(parseIsAdjustment(false), false);
    assert.throws(() => parseIsAdjustment("true"), (err) => err.status === 400);
    assert.throws(() => parseIsAdjustment(1), (err) => err.status === 400);
  });
});

describe("notes, source, category, and query helpers", () => {
  test("normalizes notes, sources, and ids", () => {
    assert.equal(normalizeExpenseNotes(undefined), null);
    assert.equal(normalizeExpenseNotes("   "), null);
    assert.equal(normalizeExpenseNotes("  Monthly BIR  "), "Monthly BIR");
    assert.throws(() => normalizeExpenseNotes(42), (err) => err.status === 400);

    assert.equal(parseExpenseSource(undefined), "manual");
    assert.equal(parseExpenseSource("csv_import"), "csv_import");
    assert.equal(parseExpenseSource("payroll"), "payroll");
    assert.throws(() => parseExpenseSource("sheet"), (err) => err.status === 400);

    assert.equal(parsePositiveIntId("12"), 12);
    assert.equal(parsePositiveIntId("0"), null);
    assert.equal(parsePositiveIntId("-3"), null);
    assert.equal(parsePositiveIntId("abc"), null);

    assert.equal(parseCategoryIdInput(undefined), null);
    assert.equal(parseCategoryIdInput("7"), 7);
    assert.throws(() => parseCategoryIdInput("0"), (err) => err.status === 400);
    assert.throws(() => parseCategoryIdInput(true), (err) => err.status === 400);

    assert.deepEqual(assertExpenseCategoryExists([{ id: 3, name: "Rent" }]), {
      id: 3,
      name: "Rent",
    });
    assert.throws(() => assertExpenseCategoryExists([]), (err) => err.status === 400);
  });

  test("parseExpenseListQuery validates dates, ranges, filters, and optional pagination", () => {
    assert.deepEqual(parseExpenseListQuery({}), {
      from: null,
      to: null,
      category_id: null,
      source: null,
      q: null,
      limit: null,
      offset: 0,
    });

    assert.deepEqual(
      parseExpenseListQuery({
        from: "2026-01-01",
        to: "2026-01-31",
        category_id: "4",
        source: "csv_import",
        q: "  water ",
        limit: "2500",
        offset: "20",
      }),
      {
        from: "2026-01-01",
        to: "2026-01-31",
        category_id: 4,
        source: "csv_import",
        q: "water",
        limit: MAX_EXPENSE_LIST_LIMIT,
        offset: 20,
      }
    );

    assert.throws(
      () => parseExpenseListQuery({ from: "2026-02-10", to: "2026-02-01" }),
      (err) => err.status === 400
    );
    assert.throws(
      () => parseExpenseListQuery({ from: "2026-02-30" }),
      (err) => err.status === 400
    );
    assert.throws(
      () => parseExpenseListQuery({ limit: "0" }),
      (err) => err.status === 400
    );
    assert.throws(
      () => parseExpenseListQuery({ offset: "-1" }),
      (err) => err.status === 400
    );
  });

  test("escapeLikePattern and toExpenseErrorResponse", () => {
    assert.equal(escapeLikePattern("50%_off!deal"), "50!%!_off!!deal");
    assert.deepEqual(
      toExpenseErrorResponse(Object.assign(new Error("dup"), { code: "23505" }), "Duplicate"),
      { status: 409, message: "Duplicate" }
    );
    assert.deepEqual(
      toExpenseErrorResponse(Object.assign(new Error("fk"), { code: "23503" })),
      { status: 400, message: "Invalid expense reference or constraint" }
    );
    assert.deepEqual(toExpenseErrorResponse(new Error("boom")), {
      status: 500,
      message: "Internal Server Error",
    });
  });
});
