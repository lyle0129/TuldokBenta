import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import {
  CATEGORY_CODE_MAX,
  MAX_EXPENSE_LIST_LIMIT,
  MAX_IMPORT_CHECK_HASHES,
  MAX_IMPORT_ROWS,
  IMPORT_HASH_MAX,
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
  parsePaginatedFlag,
  DEFAULT_EXPENSE_PAGE_SIZE,
  escapeLikePattern,
  parseImportCheckHashes,
  parseRecordedAt,
  parseOptionalImportHash,
  allocateUniqueCategoryCode,
  parseBulkImportRows,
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

  test("parsePaginatedFlag accepts booleans, 1/0, empty, and rejects invalid values", () => {
    assert.equal(DEFAULT_EXPENSE_PAGE_SIZE, 20);
    assert.equal(parsePaginatedFlag(undefined), false);
    assert.equal(parsePaginatedFlag(null), false);
    assert.equal(parsePaginatedFlag(""), false);
    assert.equal(parsePaginatedFlag(false), false);
    assert.equal(parsePaginatedFlag("false"), false);
    assert.equal(parsePaginatedFlag("0"), false);
    assert.equal(parsePaginatedFlag(true), true);
    assert.equal(parsePaginatedFlag("true"), true);
    assert.equal(parsePaginatedFlag(" TRUE "), true);
    assert.equal(parsePaginatedFlag("1"), true);
    for (const bad of ["yes", "2", "maybe", {}]) {
      assert.throws(
        () => parsePaginatedFlag(bad),
        (err) => err.status === 400
      );
    }
  });

  test("escapeLikePattern and toExpenseErrorResponse", () => {
    assert.equal(escapeLikePattern("50%_off!deal"), "50!%!_off!!deal");
    assert.deepEqual(
      toExpenseErrorResponse(Object.assign(new Error("dup"), { code: "23505" }), "Duplicate"),
      { status: 409, message: "Duplicate" }
    );
    assert.deepEqual(
      toExpenseErrorResponse(
        Object.assign(new Error("dup hash"), {
          code: "23505",
          constraint: "expenses_shop_import_hash_active_unique",
        })
      ),
      {
        status: 409,
        message: "One or more rows have already been imported into this shop",
      }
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

describe("CSV bulk import validation helpers", () => {
  test("parseImportCheckHashes validates, trims, and deduplicates hashes", () => {
    const h1 = "a".repeat(64);
    const h2 = "b".repeat(64);
    assert.deepEqual(parseImportCheckHashes([`  ${h1} `, h2, h1]), [h1, h2]);

    for (const bad of [
      null,
      undefined,
      [],
      [""],
      ["   "],
      [123],
      ["x".repeat(IMPORT_HASH_MAX + 1)],
      Array.from({ length: MAX_IMPORT_CHECK_HASHES + 1 }, (_, i) => `h-${i}`),
    ]) {
      assert.throws(
        () => parseImportCheckHashes(bad),
        (err) => err.status === 400
      );
    }
  });

  test("parseRecordedAt and parseOptionalImportHash handle optional and invalid inputs", () => {
    assert.equal(parseRecordedAt(undefined), null);
    assert.equal(parseRecordedAt("   "), null);
    assert.equal(
      parseRecordedAt("2025-04-24T08:30:00Z"),
      "2025-04-24T08:30:00.000Z"
    );
    assert.throws(() => parseRecordedAt("not-a-date"), (err) => err.status === 400);
    assert.throws(() => parseRecordedAt(12345), (err) => err.status === 400);

    assert.equal(parseOptionalImportHash(null), null);
    assert.equal(parseOptionalImportHash("  "), null);
    assert.equal(parseOptionalImportHash(" abc123 "), "abc123");
    assert.throws(
      () => parseOptionalImportHash("z".repeat(IMPORT_HASH_MAX + 1)),
      (err) => err.status === 400
    );
  });

  test("allocateUniqueCategoryCode avoids collisions and enforces max length", () => {
    const used = new Set(["detergent-fabcon", "category"]);
    assert.equal(
      allocateUniqueCategoryCode("Detergent / Fabcon", used),
      "detergent-fabcon-2"
    );
    assert.equal(
      allocateUniqueCategoryCode("Detergent + Fabcon", used),
      "detergent-fabcon-3"
    );
    assert.equal(allocateUniqueCategoryCode("!!!", used), "category-2");

    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 80 }), {
          minLength: 1,
          maxLength: 30,
        }),
        (names) => {
          const seen = new Set();
          for (const name of names) {
            const code = allocateUniqueCategoryCode(name, seen);
            assert.ok(code.length >= 1 && code.length <= CATEGORY_CODE_MAX);
          }
          assert.equal(seen.size, names.length);
        }
      ),
      { numRuns: 150 }
    );
  });

  test("parseBulkImportRows validates rows, auto-tags negatives as adjustments, and computes totals/dateRange", () => {
    const parsed = parseBulkImportRows([
      {
        expense_date: "2025-04-24",
        recorded_at: "2025-04-24T09:15:00Z",
        category_name: "  Government Fees ",
        amount: 1500.555,
        notes: "Monthly\nMaintenance BIR",
        import_hash: "h".repeat(64),
      },
      {
        expense_date: "2025-05-08",
        category_name: "Gas",
        amount: -7398.5,
        is_adjustment: false,
        notes: "  For balancing  ",
        import_hash: "g".repeat(64),
      },
    ]);

    assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.rows[0].category_name, "Government Fees");
    assert.equal(parsed.rows[0].amount, 1500.56);
    assert.equal(parsed.rows[0].is_adjustment, false);
    assert.equal(parsed.rows[0].notes, "Monthly\nMaintenance BIR");
    assert.equal(parsed.rows[1].amount, -7398.5);
    assert.equal(parsed.rows[1].is_adjustment, true);
    assert.equal(parsed.rows[1].recorded_at, null);
    assert.equal(parsed.totalAmount, -5897.94);
    assert.deepEqual(parsed.dateRange, { from: "2025-04-24", to: "2025-05-08" });

    // Rejects duplicate import_hash within the same batch with 409
    assert.throws(
      () =>
        parseBulkImportRows([
          {
            expense_date: "2025-05-01",
            category_name: "Gas",
            amount: 100,
            import_hash: "dup",
          },
          {
            expense_date: "2025-05-01",
            category_name: "Gas",
            amount: 100,
            import_hash: "dup",
          },
        ]),
      (err) => err.status === 409
    );

    // Rejects empty batch, oversized batch, zero amount, invalid date, blank category
    for (const bad of [
      null,
      [],
      Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => ({
        expense_date: "2025-05-01",
        category_name: "Gas",
        amount: 10,
      })),
      [{ expense_date: "05/01/2025", category_name: "Gas", amount: 10 }],
      [{ expense_date: "2025-05-01", category_name: "  ", amount: 10 }],
      [{ expense_date: "2025-05-01", category_name: "Gas", amount: 0 }],
    ]) {
      assert.throws(
        () => parseBulkImportRows(bad),
        (err) => err.status === 400
      );
    }
  });

  test("P4: parseBulkImportRows preserves exact sum and min/max date invariants", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            day: fc.integer({ min: 1, max: 28 }),
            month: fc.integer({ min: 1, max: 12 }),
            cents: fc.integer({ min: 1, max: 500_000 }),
            neg: fc.boolean(),
          }),
          { minLength: 1, maxLength: 25 }
        ),
        (items) => {
          const input = items.map((it, idx) => ({
            expense_date: `2025-${String(it.month).padStart(2, "0")}-${String(it.day).padStart(2, "0")}`,
            category_name: `Cat ${idx % 4}`,
            amount: (it.neg ? -1 : 1) * (it.cents / 100),
          }));
          const res = parseBulkImportRows(input);
          const expectedSum = Number(
            res.rows.reduce((acc, r) => acc + r.amount, 0).toFixed(2)
          ) || 0;
          assert.equal(res.totalAmount, expectedSum);
          for (const row of res.rows) {
            assert.ok(row.expense_date >= res.dateRange.from);
            assert.ok(row.expense_date <= res.dateRange.to);
            if (row.amount < 0) assert.equal(row.is_adjustment, true);
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});
