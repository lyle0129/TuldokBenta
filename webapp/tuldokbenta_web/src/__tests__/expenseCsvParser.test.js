/**
 * Subject: utils/expenseCsvParser.js
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyExistingHashes,
  detectColumnMapping,
  parseCsvAmount,
  parseCsvExpenseDate,
  parseExpenseCsv,
  reclassifyImportRow,
  sha256Hex,
  summarizeImportRows,
} from "../utils/expenseCsvParser";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("expenseCsvParser — primitive parsers", () => {
  it("parses M/D/YYYY (1-4 digit years) and YYYY-MM-DD strictly", () => {
    expect(parseCsvExpenseDate("4/24/0025")).toEqual({
      iso: "0025-04-24",
      year: 25,
      month: 4,
      day: 24,
    });
    expect(parseCsvExpenseDate("5/8/2015")).toEqual({
      iso: "2015-05-08",
      year: 2015,
      month: 5,
      day: 8,
    });
    expect(parseCsvExpenseDate("2025-12-05")).toEqual({
      iso: "2025-12-05",
      year: 2025,
      month: 12,
      day: 5,
    });

    expect(parseCsvExpenseDate("2/30/2025")).toBeNull();
    expect(parseCsvExpenseDate("2025-02-29")).toBeNull();
    expect(parseCsvExpenseDate("not-a-date")).toBeNull();
    expect(parseCsvExpenseDate("")).toBeNull();
  });

  it("strips currency symbols and commas from amounts and rejects 0 or non-numeric", () => {
    expect(parseCsvAmount("₱1,250.50")).toBe(1250.5);
    expect(parseCsvAmount("$450.00")).toBe(450);
    expect(parseCsvAmount("PHP 99.995")).toBe(100);
    expect(parseCsvAmount("-7,398.5")).toBe(-7398.5);
    expect(parseCsvAmount("(200.00)")).toBe(-200);

    expect(parseCsvAmount("0")).toBeNull();
    expect(parseCsvAmount("₱0.00")).toBeNull();
    expect(parseCsvAmount("abc")).toBeNull();
    expect(parseCsvAmount("")).toBeNull();
  });

  it("produces identical SHA-256 digests with Web Crypto and pure-JS fallback", async () => {
    const sample = "2025-04-24|Government Fees|1500.00|Monthly BIR|0";
    const nativeDigest = await sha256Hex(sample);
    expect(nativeDigest).toMatch(/^[0-9a-f]{64}$/);

    vi.stubGlobal("crypto", undefined);
    const fallbackDigest = await sha256Hex(sample);
    expect(fallbackDigest).toBe(nativeDigest);
  });
});

describe("expenseCsvParser — Spincredible real-world CSV fixtures", () => {
  const SPINCREDIBLE_CSV = [
    "Timestamp, Date of Expense ,Type of Expense,Amount,Notes",
    '4/24/2025 10:15:00,4/24/0025,Government Fees,"₱1,500.00","Montjly',
    'Maintenance BIR"',
    '5/9/2025 08:00:00,5/8/2015,Plastics,650,"5 packs of',
    'Plaatics "',
    '5/10/2025 14:20:00,5/10/2025,Gas,-7398.5,"For balancing"',
    ',5/11/2025,Detergent/fabcon,"$2,400.75",Restock',
  ].join("\n");

  it("parses multi-line quoted notes, currency formatting, date typos, and negative reversals", async () => {
    const { headers, mapping, rows } = await parseExpenseCsv(SPINCREDIBLE_CSV);

    expect(headers).toEqual([
      "Timestamp",
      "Date of Expense",
      "Type of Expense",
      "Amount",
      "Notes",
    ]);
    expect(mapping).toEqual({
      recorded_at: 0,
      expense_date: 1,
      category_name: 2,
      amount: 3,
      notes: 4,
    });
    expect(rows).toHaveLength(4);

    // Row 1: 4/24/0025 + Timestamp 4/24/2025 + multi-line BIR note
    expect(rows[0].expense_date).toBe("0025-04-24");
    expect(rows[0].amount).toBe(1500);
    expect(rows[0].notes).toBe("Montjly\nMaintenance BIR");
    expect(rows[0].hasError).toBe(false);
    expect(rows[0].checked).toBe(true);
    expect(rows[0].dateAnomaly).toMatchObject({
      actualYear: 25,
      suggestedYear: 2025,
      suggestedDate: "2025-04-24",
    });

    // Row 2: 5/8/2015 + Timestamp 5/9/2025 + multi-line Plastics note
    expect(rows[1].expense_date).toBe("2015-05-08");
    expect(rows[1].notes).toBe("5 packs of\nPlaatics");
    expect(rows[1].dateAnomaly).toMatchObject({
      actualYear: 2015,
      suggestedYear: 2025,
      suggestedDate: "2025-05-08",
    });

    // Row 3: -7398.5 reversal
    expect(rows[2].expense_date).toBe("2025-05-10");
    expect(rows[2].amount).toBe(-7398.5);
    expect(rows[2].isReversal).toBe(true);
    expect(rows[2].is_adjustment).toBe(true);
    expect(rows[2].dateAnomaly).toBeNull();
    expect(rows[2].checked).toBe(true);

    // Row 4: currency formatted "$2,400.75" without timestamp
    expect(rows[3].recorded_at).toBeNull();
    expect(rows[3].amount).toBe(2400.75);
    expect(rows[3].dateAnomaly).toBeNull();
  });

  it("clears dateAnomaly on one-click fix while preserving deterministic import_hash", async () => {
    const { rows } = await parseExpenseCsv(SPINCREDIBLE_CSV);
    const originalHash = rows[0].import_hash;

    const fixed = reclassifyImportRow(rows[0], {
      expense_date: rows[0].dateAnomaly.suggestedDate,
    });
    expect(fixed.expense_date).toBe("2025-04-24");
    expect(fixed.dateAnomaly).toBeNull();
    expect(fixed.hasError).toBe(false);
    expect(fixed.import_hash).toBe(originalHash);
  });

  it("assigns distinct deterministic hashes to duplicate rows within one CSV and matches on re-upload", async () => {
    const duplicateLinesCsv = [
      "Timestamp,Date of Expense,Type of Expense,Amount,Notes",
      "5/1/2025,5/1/2025,Water,350,Delivery",
      "5/1/2025,5/1/2025,Water,350,Delivery",
    ].join("\n");

    const firstPass = await parseExpenseCsv(duplicateLinesCsv);
    const secondPass = await parseExpenseCsv(duplicateLinesCsv);

    expect(firstPass.rows[0].occurrenceIndex).toBe(0);
    expect(firstPass.rows[1].occurrenceIndex).toBe(1);
    expect(firstPass.rows[0].import_hash).not.toBe(
      firstPass.rows[1].import_hash
    );
    expect(firstPass.rows.map((r) => r.import_hash)).toEqual(
      secondPass.rows.map((r) => r.import_hash)
    );

    const withDupCheck = applyExistingHashes(secondPass.rows, [
      firstPass.rows[0].import_hash,
    ]);
    expect(withDupCheck[0].isDuplicate).toBe(true);
    expect(withDupCheck[0].checked).toBe(false);
    expect(withDupCheck[1].isDuplicate).toBe(false);
    expect(withDupCheck[1].checked).toBe(true);
  });

  it("supports manual column mapping override when headers vary", async () => {
    const customCsv = [
      "Logged At,Spent On,Bucket,Cost,Comment",
      "2025-06-01,2025-06-01,Electricity,1200,June Meralco",
    ].join("\n");

    const autoHeaders = ["Logged At", "Spent On", "Bucket", "Cost", "Comment"];
    const detected = detectColumnMapping(autoHeaders);
    expect(detected.amount).toBe(3);
    expect(detected.expense_date).toBeNull();

    const { rows } = await parseExpenseCsv(customCsv, {
      mapping: {
        recorded_at: 0,
        expense_date: 1,
        category_name: 2,
        amount: 3,
        notes: 4,
      },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].expense_date).toBe("2025-06-01");
    expect(rows[0].category_name).toBe("Electricity");
    expect(rows[0].amount).toBe(1200);
    expect(rows[0].notes).toBe("June Meralco");
    expect(rows[0].hasError).toBe(false);
  });

  it("marks blocking errors unchecked until fixed inline and summarizes net total & new categories", async () => {
    const badCsv = [
      "Timestamp,Date of Expense,Type of Expense,Amount,Notes",
      "5/1/2025,bad-date,Rent,5000,Bad date",
      "5/2/2025,5/2/2025,,300,Missing category",
      "5/3/2025,5/3/2025,Gas,0,Zero amount",
      "5/4/2025,5/4/2025,Rent,5000,Valid",
      "5/5/2025,5/5/2025,New Supplies,-250,Valid reversal",
    ].join("\n");

    const { rows } = await parseExpenseCsv(badCsv);
    expect(rows[0].hasError).toBe(true);
    expect(rows[0].checked).toBe(false);
    expect(rows[1].hasError).toBe(true);
    expect(rows[2].hasError).toBe(true);
    expect(rows[3].hasError).toBe(false);
    expect(rows[3].checked).toBe(true);
    expect(rows[4].hasError).toBe(false);
    expect(rows[4].checked).toBe(true);

    // Fixing row 0 inline clears error and enables checkbox automatically
    const fixedRow0 = reclassifyImportRow(rows[0], {
      expense_date: "2025-05-01",
    });
    expect(fixedRow0.hasError).toBe(false);
    expect(fixedRow0.checked).toBe(true);

    const summary = summarizeImportRows(rows, [{ id: 1, name: "Rent" }]);
    expect(summary).toEqual({
      totalRows: 5,
      readyCount: 2,
      warningCount: 0,
      duplicateCount: 0,
      errorCount: 3,
      netTotal: 4750,
      newCategories: ["New Supplies"],
    });
  });
});
