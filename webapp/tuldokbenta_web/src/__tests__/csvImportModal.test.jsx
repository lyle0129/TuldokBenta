/**
 * Subject: components/expenses/CsvImportModal.jsx
 */
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CsvImportModal from "../components/expenses/CsvImportModal";

afterEach(() => {
  vi.restoreAllMocks();
});

const SAMPLE_CSV = [
  "Timestamp,Date of Expense,Type of Expense,Amount,Notes",
  '4/24/2025,4/24/0025,Government Fees,1500,"Montjly',
  'Maintenance BIR"',
  "5/1/2025,5/1/2025,Gas,-7398.5,For balancing",
  "5/2/2025,5/2/2025,Rent,5000,Already imported row",
].join("\n");

describe("CsvImportModal", () => {
  it("runs /import/check on parse, displays summary/badges, supports Fix to <year>, and commits selected rows", async () => {
    const existingCategories = [
      { id: 1, name: "Rent" },
      { id: 2, name: "Gas" },
    ];

    // Pretend row 3 (Rent 5000) already exists in DB
    const onCheckHashes = vi.fn(async (hashes) => [hashes[2]]);
    const onImport = vi.fn(async (rows) => ({
      importedCount: rows.length,
      totalAmount: rows.reduce((s, r) => s + r.amount, 0),
      categoriesCreated: [{ id: 10, name: "Government Fees" }],
    }));
    const onClose = vi.fn();

    render(
      <CsvImportModal
        open={true}
        existingCategories={existingCategories}
        onCheckHashes={onCheckHashes}
        onImport={onImport}
        onClose={onClose}
      />
    );

    const textarea = screen.getByLabelText("Paste CSV content");
    fireEvent.change(textarea, { target: { value: SAMPLE_CSV } });
    fireEvent.click(screen.getByRole("button", { name: "Parse CSV" }));

    await waitFor(() => expect(onCheckHashes).toHaveBeenCalledTimes(1));

    // Summary: 2 ready, 1 warning, 1 duplicate skipped, Net total ₱-5898.50
    await waitFor(() =>
      expect(screen.getByText(/2 rows ready/i)).toBeInTheDocument()
    );
    expect(screen.getByText(/1 warning/i)).toBeInTheDocument();
    expect(screen.getByText(/1 duplicate skipped/i)).toBeInTheDocument();
    expect(screen.getByText(/Net total: ₱-5898\.50/)).toBeInTheDocument();
    expect(screen.getByText("Government Fees")).toBeInTheDocument();

    // Badges
    expect(screen.getByText("Warning")).toBeInTheDocument();
    expect(screen.getByText("Reversal")).toBeInTheDocument();
    expect(screen.getByText("Duplicate")).toBeInTheDocument();
    expect(
      within(screen.getByRole("table")).getByText(/Montjly\s+Maintenance BIR/)
    ).toBeInTheDocument();

    // Duplicate row checkbox is unchecked by default
    expect(screen.getByLabelText("Select row 4")).not.toBeChecked();

    // One-click "Fix to 2025" clears warning and updates date input
    fireEvent.click(screen.getByRole("button", { name: "Fix to 2025" }));
    expect(screen.queryByRole("button", { name: "Fix to 2025" })).toBeNull();
    expect(screen.getByText(/0 warnings/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Row 2 date")).toHaveValue("2025-04-24");

    // Step 2: Commit selected rows
    fireEvent.click(
      screen.getByRole("button", { name: "Import Selected Rows (2)" })
    );

    await waitFor(() => expect(onImport).toHaveBeenCalledTimes(1));
    const committedRows = onImport.mock.calls[0][0];
    expect(committedRows).toHaveLength(2);
    expect(committedRows[0]).toMatchObject({
      expense_date: "2025-04-24",
      category_name: "Government Fees",
      amount: 1500,
      notes: "Montjly\nMaintenance BIR",
      is_adjustment: false,
    });
    expect(committedRows[1]).toMatchObject({
      expense_date: "2025-05-01",
      category_name: "Gas",
      amount: -7398.5,
      is_adjustment: true,
    });

    await waitFor(() =>
      expect(screen.getByText(/Imported 2 expenses/i)).toBeInTheDocument()
    );
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("handles .csv file upload and manual column mapping override", async () => {
    const customCsv = [
      "Spent On,Bucket,Cost,Comment",
      "2025-06-15,Water,320.50,June water",
    ].join("\n");

    const onCheckHashes = vi.fn(async () => []);
    const onImport = vi.fn(async (rows) => ({
      importedCount: rows.length,
      totalAmount: 320.5,
      categoriesCreated: [],
    }));

    render(
      <CsvImportModal
        open={true}
        existingCategories={[{ id: 1, name: "Water" }]}
        onCheckHashes={onCheckHashes}
        onImport={onImport}
        onClose={vi.fn()}
      />
    );

    const fileInput = screen.getByLabelText("Upload CSV file");
    const file = new File([customCsv], "expenses.csv", { type: "text/csv" });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() =>
      expect(screen.getByText(/0 rows ready/i)).toBeInTheDocument()
    );

    // Open Column Mapping and map Spent On -> Date of Expense, Bucket -> Type of Expense
    fireEvent.click(screen.getByRole("button", { name: "Column Mapping" }));
    fireEvent.change(screen.getByLabelText("Map Date of Expense *"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("Map Type of Expense *"), {
      target: { value: "1" },
    });

    await waitFor(() =>
      expect(screen.getByText(/1 row ready/i)).toBeInTheDocument()
    );
    expect(screen.getByLabelText("Row 2 date")).toHaveValue("2025-06-15");
    expect(screen.getByLabelText("Row 2 category")).toHaveValue("Water");
    expect(screen.getByLabelText("Row 2 amount")).toHaveValue("320.5");
  });
});
