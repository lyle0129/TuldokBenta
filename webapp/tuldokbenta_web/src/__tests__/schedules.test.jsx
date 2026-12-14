import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { renderWithQuery } from "./utils/renderWithQuery.jsx";
import { clearSession } from "../utils/session";
import {
  buildMonthDays,
  currentMonthString,
  formatTimeRange,
  shiftMonth,
} from "../hooks/useSchedules";
import Schedules from "../pages/Schedules";
import MySchedule from "../pages/MySchedule";

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(body),
});

beforeEach(() => {
  localStorage.clear();
  clearSession();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  clearSession();
  localStorage.clear();
  document.body.style.overflow = "";
});

describe("schedule calendar helpers", () => {
  it("computes days in leap and non-leap months and shifts months cleanly", () => {
    expect(buildMonthDays("2024-02")).toHaveLength(29);
    expect(buildMonthDays("2025-02")).toHaveLength(28);
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(formatTimeRange("08:00:00", "17:00:00")).toBe("08:00–17:00");
    expect(formatTimeRange("08:00", null)).toBe("From 08:00");
    expect(formatTimeRange(null, null)).toBe("");
  });
});

describe("Schedules (manager grid)", () => {
  it("loads workers & shifts, edits a cell, fills weekdays, and saves bulk updates", async () => {
    const initialMonth = currentMonthString();
    const workers = [
      { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
      { user_id: 11, username: "ben", full_name: "Ben Cruz", role: "worker", is_active: true },
    ];

    const bulkRequests = [];
    const fetchMock = vi.fn((url, options) => {
      const u = String(url);
      if (u.includes("/schedules/bulk")) {
        const body = JSON.parse(options.body);
        bulkRequests.push(body);
        return Promise.resolve(
          jsonResponse(200, {
            month: body.month,
            upserted_count: body.entries.filter((e) => e.action !== "delete").length,
            deleted_count: body.entries.filter((e) => e.action === "delete").length,
            upserted: [],
            deleted: [],
          })
        );
      }

      const monthMatch = /month=(\d{4}-\d{2})/.exec(u);
      const reqMonth = monthMatch ? monthMatch[1] : initialMonth;
      return Promise.resolve(
        jsonResponse(200, {
          month: reqMonth,
          start_date: `${reqMonth}-01`,
          end_date: `${reqMonth}-31`,
          days_in_month: 31,
          workers,
          schedules:
            reqMonth === "2026-12"
              ? [
                  {
                    id: 1,
                    shop_id: 1,
                    user_id: 10,
                    duty_date: "2026-12-01",
                    shift_label: "Opening",
                    start_time: "07:00:00",
                    end_time: "15:00:00",
                    notes: "Open till",
                  },
                ]
              : [],
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<Schedules />);

    // Switch to deterministic December 2026
    const monthInput = screen.getByLabelText("Schedule month");
    fireEvent.change(monthInput, { target: { value: "2026-12" } });

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Ana Santos")).toBeInTheDocument();
    expect(within(table).getByText("Ben Cruz")).toBeInTheDocument();

    // Existing shift appears on 2026-12-01 for Ana
    const anaDay1Btn = screen.getByRole("button", {
      name: "Ana Santos on 2026-12-01: Opening",
    });
    expect(anaDay1Btn).toBeInTheDocument();

    // Edit Ben's 2026-12-02 cell via modal
    fireEvent.click(
      screen.getByRole("button", {
        name: "Ben Cruz on 2026-12-02: Unassigned",
      })
    );

    const dialog = screen.getByRole("dialog", { name: "Ben Cruz · 2026-12-02" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Closing" }));
    fireEvent.change(within(dialog).getByLabelText("Notes (optional)"), {
      target: { value: "Lock up" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply Shift" }));

    expect(
      screen.getByRole("button", { name: "Ben Cruz on 2026-12-02: Closing" })
    ).toBeInTheDocument();
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();

    // Save schedule
    fireEvent.click(screen.getByRole("button", { name: "Save Schedule" }));

    await waitFor(() => expect(bulkRequests).toHaveLength(1));
    expect(bulkRequests[0]).toEqual({
      month: "2026-12",
      entries: [
        {
          user_id: 11,
          duty_date: "2026-12-02",
          action: "upsert",
          shift_label: "Closing",
          start_time: "13:00",
          end_time: "21:00",
          notes: "Lock up",
        },
      ],
    });

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Saved December 2026 schedule (1 updated, 0 cleared)."
      )
    );
  });

  it("quick-fills weekdays Full Day for selected worker", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        jsonResponse(200, {
          month: "2026-12",
          start_date: "2026-12-01",
          end_date: "2026-12-31",
          days_in_month: 31,
          workers: [
            { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
          ],
          schedules: [],
        })
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<Schedules />);
    fireEvent.change(screen.getByLabelText("Schedule month"), {
      target: { value: "2026-12" },
    });

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Ana Santos")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Fill Weekdays Full Day" })
    );

    // December 2026 has 23 weekdays (Tue Dec 1 .. Thu Dec 31)
    expect(screen.getByText("23 unsaved changes")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ana Santos on 2026-12-01: Full Day" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ana Santos on 2026-12-05: Unassigned" })
    ).toBeInTheDocument();
  });
});

describe("MySchedule (worker read-only view)", () => {
  it("renders signed-in worker's assigned shifts for selected month without edit controls", async () => {
    const requestedUrls = [];
    const fetchMock = vi.fn((url) => {
      const u = String(url);
      requestedUrls.push(u);
      const monthMatch = /month=(\d{4}-\d{2})/.exec(u);
      const reqMonth = monthMatch ? monthMatch[1] : "2026-12";
      return Promise.resolve(
        jsonResponse(200, {
          month: reqMonth,
          start_date: `${reqMonth}-01`,
          end_date: `${reqMonth}-31`,
          days_in_month: 31,
          schedules:
            reqMonth === "2026-12"
              ? [
                  {
                    id: 5,
                    shop_id: 1,
                    shop_name: "Main Branch",
                    user_id: 1,
                    duty_date: "2026-12-10",
                    shift_label: "Full Day",
                    start_time: "08:00:00",
                    end_time: "17:00:00",
                    notes: "Main counter",
                  },
                ]
              : [],
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<MySchedule />);
    fireEvent.change(screen.getByLabelText("Schedule month"), {
      target: { value: "2026-12" },
    });

    await waitFor(() =>
      expect(screen.getByText("2026-12-10")).toBeInTheDocument()
    );
    expect(screen.getAllByText("Main Branch").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Full Day").length).toBeGreaterThan(0);
    expect(screen.getAllByText("08:00–17:00").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Main counter").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Save Schedule" })).toBeNull();

    // Navigating to next month requests 2027-01
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    await waitFor(() =>
      expect(
        requestedUrls.some((u) => u.includes("/schedules/mine?month=2027-01"))
      ).toBe(true)
    );
    expect(
      await screen.findByText("No shifts scheduled for January 2027.")
    ).toBeInTheDocument();
  });
});
