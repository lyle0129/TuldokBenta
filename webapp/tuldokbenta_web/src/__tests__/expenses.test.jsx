/**
 * Subject: pages/Expenses.jsx, hooks/useExpenses.js, and components/expenses/*
 */
import React from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Expenses from "../pages/Expenses";
import { queryKeys } from "../queryClient";
import {
  createTestQueryClient,
  renderWithQuery,
} from "./utils/renderWithQuery.jsx";

const CATEGORIES = [
  {
    id: 1,
    code: "rent",
    name: "Rent",
    sort_order: 1,
    is_active: true,
    usage_count: 2,
  },
  {
    id: 2,
    code: "electricity",
    name: "Electricity",
    sort_order: 2,
    is_active: true,
    usage_count: 1,
  },
  {
    id: 3,
    code: "old_misc",
    name: "Old Misc",
    sort_order: 3,
    is_active: false,
    usage_count: 0,
  },
];

const EXPENSES = [
  {
    id: 10,
    expense_date: "2026-12-10",
    category_id: 1,
    category_name: "Rent",
    amount: "5000.00",
    notes: "December shop rent",
    is_adjustment: false,
    source: "manual",
  },
  {
    id: 11,
    expense_date: "2026-12-11",
    category_id: 2,
    category_name: "Electricity",
    amount: "1200.50",
    notes: "Meralco\nBill",
    is_adjustment: false,
    source: "csv_import",
  },
  {
    id: 12,
    expense_date: "2026-12-12",
    category_id: 1,
    category_name: "Rent",
    amount: "-500.00",
    notes: "Reversal of double posting",
    is_adjustment: true,
    source: "payroll",
  },
];

const stubExpensesFetch = ({
  categories = CATEGORIES,
  expenses = EXPENSES,
} = {}) => {
  const calls = [];
  let currentCategories = [...categories];
  let currentExpenses = [...expenses];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, options) => {
      const method = options?.method ?? "GET";
      const parsedBody = options?.body ? JSON.parse(options.body) : undefined;
      const u = String(url);
      calls.push({ url: u, method, body: parsedBody });

      if (u.includes("/expense-categories/seed") && method === "POST") {
        currentCategories = [
          {
            id: 101,
            code: "salary",
            name: "Salary",
            sort_order: 1,
            is_active: true,
            usage_count: 0,
          },
        ];
        return {
          ok: true,
          status: 201,
          json: async () => currentCategories,
        };
      }

      if (u.includes("/expense-categories/reorder") && method === "PUT") {
        const order = parsedBody?.orderedIds ?? [];
        const byId = new Map(currentCategories.map((c) => [c.id, c]));
        currentCategories = order.map((id, idx) => ({
          ...byId.get(id),
          sort_order: idx + 1,
        }));
        return {
          ok: true,
          status: 200,
          json: async () => currentCategories,
        };
      }

      if (u.match(/\/expense-categories\/\d+$/) && method === "PUT") {
        const id = Number(u.split("/").pop());
        currentCategories = currentCategories.map((c) =>
          c.id === id ? { ...c, ...parsedBody } : c
        );
        return {
          ok: true,
          status: 200,
          json: async () => currentCategories.find((c) => c.id === id),
        };
      }

      if (u.match(/\/expense-categories\/\d+$/) && method === "DELETE") {
        const id = Number(u.split("/").pop());
        currentCategories = currentCategories.filter((c) => c.id !== id);
        return { ok: true, status: 200, json: async () => ({ deleted: true }) };
      }

      if (u.endsWith("/expense-categories") && method === "GET") {
        return {
          ok: true,
          status: 200,
          json: async () => currentCategories,
        };
      }

      if (u.endsWith("/expense-categories") && method === "POST") {
        const created = {
          id: 99,
          code: parsedBody.name.toLowerCase().replace(/\s+/g, "_"),
          name: parsedBody.name,
          sort_order: currentCategories.length + 1,
          is_active: true,
          usage_count: 0,
        };
        currentCategories = [...currentCategories, created];
        return { ok: true, status: 201, json: async () => created };
      }

      if (u.match(/\/expenses\/\d+$/) && method === "PUT") {
        const id = Number(u.split("/").pop());
        currentExpenses = currentExpenses.map((e) =>
          e.id === id ? { ...e, ...parsedBody } : e
        );
        return {
          ok: true,
          status: 200,
          json: async () => currentExpenses.find((e) => e.id === id),
        };
      }

      if (u.match(/\/expenses\/\d+$/) && method === "DELETE") {
        const id = Number(u.split("/").pop());
        currentExpenses = currentExpenses.filter((e) => e.id !== id);
        return { ok: true, status: 200, json: async () => ({ deleted: true }) };
      }

      if (u.includes("/expenses") && method === "GET") {
        return {
          ok: true,
          status: 200,
          json: async () => currentExpenses,
        };
      }

      if (u.endsWith("/expenses/import/check") && method === "POST") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ existingHashes: [] }),
        };
      }

      if (u.endsWith("/expenses/import") && method === "POST") {
        const importedRows = parsedBody?.rows ?? [];
        const created = importedRows.map((row, idx) => ({
          id: 300 + idx,
          expense_date: row.expense_date,
          category_id: 99,
          category_name: row.category_name,
          amount: String(row.amount),
          notes: row.notes ?? null,
          is_adjustment: Boolean(row.is_adjustment),
          source: "csv_import",
          import_hash: row.import_hash ?? null,
        }));
        currentExpenses = [...created, ...currentExpenses];
        return {
          ok: true,
          status: 201,
          json: async () => ({
            importedCount: created.length,
            totalAmount: importedRows.reduce((s, r) => s + Number(r.amount), 0),
            categoriesCreated: [],
            expenses: created,
          }),
        };
      }

      if (u.endsWith("/expenses") && method === "POST") {
        const cat = currentCategories.find(
          (c) => Number(c.id) === Number(parsedBody.category_id)
        );
        const created = {
          id: 200,
          ...parsedBody,
          category_name: cat?.name ?? "Custom",
          source: "manual",
        };
        currentExpenses = [created, ...currentExpenses];
        return { ok: true, status: 201, json: async () => created };
      }

      return { ok: true, status: 200, json: async () => [] };
    })
  );

  return calls;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Expenses page — starter templates & categories management", () => {
  it("shows starter template banner when 0 active categories exist and seeds laundry or general templates", async () => {
    const calls = stubExpensesFetch({ categories: [], expenses: [] });
    renderWithQuery(<Expenses />);

    const banner = await screen.findByRole("region", {
      name: "Expense category starter templates",
    });
    expect(
      within(banner).getByRole("button", { name: "Laundry Shop" })
    ).toBeInTheDocument();
    expect(
      within(banner).getByRole("button", { name: "General Business" })
    ).toBeInTheDocument();
    expect(
      within(banner).getByRole("button", { name: "Add Custom Category" })
    ).toBeInTheDocument();

    fireEvent.click(within(banner).getByRole("button", { name: "Laundry Shop" }));

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.url.endsWith("/expense-categories/seed") &&
            c.body?.template === "laundry"
        )
      ).toBe(true)
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("region", {
          name: "Expense category starter templates",
        })
      ).toBeNull()
    );
  });

  it("supports creating, renaming, toggling active, reordering, and soft-deleting categories with optional reason", async () => {
    const calls = stubExpensesFetch({ expenses: [] });
    const client = createTestQueryClient({ gcTime: 60_000 });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    renderWithQuery(<Expenses />, { client });

    const categoriesTab = await screen.findByRole("tab", {
      name: /Categories \(2\)/i,
    });
    fireEvent.click(categoriesTab);

    await waitFor(() => expect(screen.getByText("Rent")).toBeInTheDocument());
    expect(screen.getByText("Used by 2 expenses")).toBeInTheDocument();

    // Create custom category
    fireEvent.change(screen.getByLabelText("New category name"), {
      target: { value: "Water" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add Category" }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.url.endsWith("/expense-categories") &&
            c.body?.name === "Water"
        )
      ).toBe(true)
    );

    // Reorder: move Electricity up
    fireEvent.click(screen.getByRole("button", { name: "Move Electricity up" }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PUT" &&
            c.url.endsWith("/expense-categories/reorder") &&
            Array.isArray(c.body?.orderedIds)
        )
      ).toBe(true)
    );

    // Rename Rent
    const renameButtons = screen.getAllByRole("button", { name: "Rename" });
    fireEvent.click(renameButtons[0]);
    const renameInput = screen.getByLabelText(/Rename /);
    fireEvent.change(renameInput, { target: { value: "Store Rent" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PUT" &&
            c.url.includes("/expense-categories/") &&
            c.body?.name === "Store Rent"
        )
      ).toBe(true)
    );

    // Soft-delete with reason
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    fireEvent.click(deleteButtons[0]);
    const dialog = screen.getByRole("dialog", {
      name: "Delete Expense Category",
    });
    fireEvent.change(within(dialog).getByLabelText("Reason (optional)"), {
      target: { value: "Duplicate category" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "DELETE" &&
            c.url.includes("/expense-categories/") &&
            c.body?.reason === "Duplicate category"
        )
      ).toBe(true)
    );

    const invalidated = invalidateSpy.mock.calls.map((c) => c[0].queryKey);
    expect(invalidated).toContainEqual(queryKeys.trash(1));
  });
});

describe("Expenses page — ledger filters, summary, CRUD & adjustment rules", () => {
  it("renders summary totals, source badges, adjustment badge, and applies filter params", async () => {
    const calls = stubExpensesFetch();
    renderWithQuery(<Expenses />);

    await waitFor(() =>
      expect(screen.getByText("December shop rent")).toBeInTheDocument()
    );

    // Summary totals: 5000 + 1200.50 - 500 = 5700.50; regular = 6200.50; adjustment = -500.00
    expect(screen.getByText("₱5700.50")).toBeInTheDocument();
    expect(screen.getByText("₱6200.50")).toBeInTheDocument();
    expect(screen.getAllByText("₱-500.00").length).toBeGreaterThanOrEqual(1);

    // Source & Adjustment badges
    expect(screen.getAllByText("Manual").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("CSV Import").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Payroll").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Adjustment")).toBeInTheDocument();

    // Filter by source, category, search
    fireEvent.change(screen.getByLabelText("Filter by source"), {
      target: { value: "csv_import" },
    });
    fireEvent.change(screen.getByLabelText("Filter by category"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("Search expenses"), {
      target: { value: "meralco" },
    });

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "GET" &&
            c.url.includes("/expenses?") &&
            c.url.includes("source=csv_import") &&
            c.url.includes("category_id=2") &&
            c.url.includes("q=meralco")
        )
      ).toBe(true)
    );
  });

  it("enforces positive amount unless Adjustment / Reversal is checked, and creates/edits/deletes expenses", async () => {
    const calls = stubExpensesFetch();
    const client = createTestQueryClient({ gcTime: 60_000 });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    renderWithQuery(<Expenses />, { client });

    await waitFor(() =>
      expect(screen.getByText("December shop rent")).toBeInTheDocument()
    );

    // Open Add Expense modal
    fireEvent.click(screen.getByRole("button", { name: "Add Expense" }));
    const addDialog = screen.getByRole("dialog", { name: "Add Expense" });

    const amountInput = within(addDialog).getByLabelText("Amount (₱)");
    const adjCheckbox = within(addDialog).getByLabelText(/Adjustment \/ Reversal/);
    const submitBtn = within(addDialog).getByRole("button", {
      name: "Add Expense",
    });

    // Negative amount rejected when Adjustment / Reversal is unchecked
    fireEvent.change(amountInput, { target: { value: "-250" } });
    expect(submitBtn).toBeDisabled();
    expect(
      within(addDialog).getByText(/Regular expenses must be greater than ₱0.00/)
    ).toBeInTheDocument();

    // Checking Adjustment / Reversal permits negative reversal amounts
    fireEvent.click(adjCheckbox);
    expect(submitBtn).toBeEnabled();

    fireEvent.change(within(addDialog).getByLabelText("Notes"), {
      target: { value: "Wrong encoding reversal" },
    });
    fireEvent.click(submitBtn);

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.url.endsWith("/expenses") &&
            c.body?.amount === -250 &&
            c.body?.is_adjustment === true &&
            c.body?.notes === "Wrong encoding reversal"
        )
      ).toBe(true)
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Edit an expense
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);
    const editDialog = screen.getByRole("dialog", { name: "Edit Expense" });
    fireEvent.change(within(editDialog).getByLabelText("Amount (₱)"), {
      target: { value: "5100" },
    });
    fireEvent.click(
      within(editDialog).getByRole("button", { name: "Save Changes" })
    );

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PUT" &&
            c.url.includes("/expenses/") &&
            c.body?.amount === 5100
        )
      ).toBe(true)
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Soft-delete an expense with reason
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]);
    const delDialog = screen.getByRole("dialog", { name: "Delete Expense" });
    fireEvent.change(within(delDialog).getByLabelText("Reason (optional)"), {
      target: { value: "Entered on wrong date" },
    });
    fireEvent.click(within(delDialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "DELETE" &&
            c.url.includes("/expenses/") &&
            c.body?.reason === "Entered on wrong date"
        )
      ).toBe(true)
    );

    const invalidated = invalidateSpy.mock.calls.map((c) => c[0].queryKey);
    expect(invalidated).toContainEqual(queryKeys.trash(1));
    expect(invalidated).toContainEqual(queryKeys.expenses(1));
    expect(invalidated).toContainEqual(queryKeys.expenseCategories(1));
  });

  it("opens CsvImportModal from Import CSV button, checks hashes, commits, and invalidates expenses & categories", async () => {
    const calls = stubExpensesFetch();
    const client = createTestQueryClient({ gcTime: 60_000 });
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");
    renderWithQuery(<Expenses />, { client });

    await waitFor(() =>
      expect(screen.getByText("December shop rent")).toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole("button", { name: "Import CSV" }));
    const dialog = screen.getByRole("dialog", {
      name: "Import Expenses from CSV",
    });

    fireEvent.change(within(dialog).getByLabelText("Paste CSV content"), {
      target: {
        value: [
          "Timestamp,Date of Expense,Type of Expense,Amount,Notes",
          "12/14/2026,12/14/2026,Water,425,CSV water bill",
        ].join("\n"),
      },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Parse CSV" }));

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" && c.url.endsWith("/expenses/import/check")
        )
      ).toBe(true)
    );

    const importBtn = await within(dialog).findByRole("button", {
      name: "Import Selected Rows (1)",
    });
    fireEvent.click(importBtn);

    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.method === "POST" && c.url.endsWith("/expenses/import")
        )
      ).toBe(true)
    );

    await waitFor(() =>
      expect(
        within(dialog).getByText(/Imported 1 expense/i)
      ).toBeInTheDocument()
    );

    const invalidated = invalidateSpy.mock.calls.map((c) => c[0].queryKey);
    expect(invalidated).toContainEqual(queryKeys.expenses(1));
    expect(invalidated).toContainEqual(queryKeys.expenseCategories(1));
  });

  it("requests server-side pages, displays full-dataset summary KPIs, and resets to offset 0 on filter change", async () => {
    const calls = [];
    const allItems = Array.from({ length: 25 }, (_, i) => ({
      id: 100 + i,
      expense_date: "2026-12-10",
      category_id: 1,
      category_name: "Rent",
      amount: "100.00",
      notes: `Ledger entry #${i + 1}`,
      is_adjustment: false,
      source: "manual",
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url, options) => {
        const method = options?.method ?? "GET";
        const u = String(url);
        calls.push({ url: u, method });

        if (u.endsWith("/expense-categories") && method === "GET") {
          return { ok: true, status: 200, json: async () => CATEGORIES };
        }
        if (u.includes("/expenses") && method === "GET") {
          const parsed = new URL(u, "http://localhost");
          const limit = Number(parsed.searchParams.get("limit")) || 20;
          const offset = Number(parsed.searchParams.get("offset")) || 0;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: allItems.slice(offset, offset + limit),
              total: allItems.length,
              limit,
              offset,
              summary: {
                total: 2500,
                count: 25,
                regularTotal: 2500,
                regularCount: 25,
                adjustmentTotal: 0,
                adjustmentCount: 0,
              },
            }),
          };
        }
        return { ok: true, status: 200, json: async () => [] };
      })
    );

    renderWithQuery(<Expenses />);

    expect(await screen.findByText("Ledger entry #1")).toBeInTheDocument();
    expect(screen.getByText("Ledger entry #20")).toBeInTheDocument();
    expect(screen.queryByText("Ledger entry #21")).toBeNull();
    expect(screen.getByText("Showing 1–20 of 25")).toBeInTheDocument();
    expect(screen.getByText("25 entries in filter")).toBeInTheDocument();
    expect(screen.getAllByText("₱2500.00").length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));

    expect(await screen.findByText("Ledger entry #21")).toBeInTheDocument();
    expect(screen.getByText("Showing 21–25 of 25")).toBeInTheDocument();
    expect(
      calls.some(
        (c) =>
          c.method === "GET" &&
          c.url.includes("limit=20") &&
          c.url.includes("offset=20") &&
          c.url.includes("paginated=true")
      )
    ).toBe(true);

    calls.length = 0;
    fireEvent.change(screen.getByLabelText("Filter by source"), {
      target: { value: "manual" },
    });

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "GET" &&
            c.url.includes("source=manual") &&
            c.url.includes("offset=0")
        )
      ).toBe(true)
    );
  });
});
