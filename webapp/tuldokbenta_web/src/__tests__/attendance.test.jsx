import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { renderWithQuery } from "./utils/renderWithQuery.jsx";
import { clearSession } from "../utils/session";
import {
  fromManilaDateTimeLocal,
  suggestShiftMetrics,
  toManilaDateTimeLocal,
} from "../hooks/useAttendance";
import Attendance from "../pages/Attendance";
import MyAttendance from "../pages/MyAttendance";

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

describe("attendance frontend helpers", () => {
  it("converts between UTC ISO and Asia/Manila datetime-local strings", () => {
    expect(toManilaDateTimeLocal("2026-12-14T00:00:00.000Z")).toBe(
      "2026-12-14T08:00"
    );
    expect(fromManilaDateTimeLocal("2026-12-14T08:00")).toBe(
      "2026-12-14T00:00:00.000Z"
    );
    expect(fromManilaDateTimeLocal("")).toBeNull();
  });

  it("suggestShiftMetrics matches half-day, full-day, and OT math", () => {
    expect(
      suggestShiftMetrics({
        timeIn: "2026-12-14T00:00:00.000Z",
        timeOut: "2026-12-14T04:00:00.000Z",
        breakMinutes: 0,
      })
    ).toEqual({ net_hours: 4, day_fraction: 0.5, ot_hours: 0 });

    expect(
      suggestShiftMetrics({
        timeIn: "2026-12-14T00:00:00.000Z",
        timeOut: "2026-12-14T10:30:00.000Z",
        breakMinutes: 30,
      })
    ).toEqual({ net_hours: 10, day_fraction: 1, ot_hours: 2 });
  });
});

describe("Attendance (manager+ workspace)", () => {
  it("renders no-fold-services banner, fold-split columns, Suggest Hours/Fraction, edit, and soft-delete", async () => {
    const postPayloads = [];
    const putPayloads = [];
    const deletePayloads = [];

    const workers = [
      { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
      { user_id: 11, username: "ben", full_name: "Ben Cruz", role: "worker", is_active: true },
    ];

    const initialLogs = [
      {
        id: 101,
        shop_id: 1,
        user_id: 10,
        username: "ana",
        full_name: "Ana Santos",
        work_date: "2026-12-14",
        time_in: "2026-12-14T00:00:00.000Z",
        time_out: "2026-12-14T09:00:00.000Z",
        break_minutes: 60,
        day_fraction: 1,
        ot_hours: 0,
        fold_share_override: null,
        source: "worker",
        notes: "Regular shift",
        shop_day_folds: 25,
        on_duty_count: 2,
        auto_fold_share: 12.5,
        effective_fold_share: 12.5,
      },
      {
        id: 102,
        shop_id: 1,
        user_id: 11,
        username: "ben",
        full_name: "Ben Cruz",
        work_date: "2026-12-14",
        time_in: null,
        time_out: null,
        break_minutes: 0,
        day_fraction: 0.5,
        ot_hours: 0,
        fold_share_override: 8,
        source: "manager",
        notes: null,
        shop_day_folds: 25,
        on_duty_count: 2,
        auto_fold_share: 12.5,
        effective_fold_share: 8,
      },
    ];

    const fetchMock = vi.fn((url, options = {}) => {
      const u = String(url);
      const method = (options.method || "GET").toUpperCase();

      if (method === "POST" && u.endsWith("/attendance")) {
        const body = JSON.parse(options.body);
        postPayloads.push(body);
        return Promise.resolve(
          jsonResponse(201, {
            attendance: { id: 103, ...body, source: "manager" },
          })
        );
      }

      if (method === "PUT" && u.includes("/attendance/101")) {
        const body = JSON.parse(options.body);
        putPayloads.push(body);
        return Promise.resolve(
          jsonResponse(200, {
            attendance: { ...initialLogs[0], ...body },
          })
        );
      }

      if (method === "DELETE" && u.includes("/attendance/102")) {
        const body = options.body ? JSON.parse(options.body) : {};
        deletePayloads.push(body);
        return Promise.resolve(jsonResponse(200, { deleted: true, id: 102 }));
      }

      return Promise.resolve(
        jsonResponse(200, {
          from: "2026-12-01",
          to: "2026-12-14",
          has_fold_services: false,
          workers,
          daily_folds: {
            "2026-12-14": {
              work_date: "2026-12-14",
              shop_day_folds: 25,
              on_duty_count: 2,
              auto_fold_share: 12.5,
            },
          },
          logs: initialLogs,
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<Attendance />);

    // Banner appears when has_fold_services is false
    expect(
      await screen.findByText(/No services have a fold count configured yet/i)
    ).toBeInTheDocument();

    const table = screen.getByRole("table");
    expect(within(table).getByText("Ana Santos")).toBeInTheDocument();
    expect(within(table).getByText("Ben Cruz")).toBeInTheDocument();
    expect(within(table).getByText("12.5 folds")).toBeInTheDocument();
    expect(within(table).getByText("8 folds")).toBeInTheDocument();
    expect(within(table).getByText("Override")).toBeInTheDocument();

    // Create flow with "Suggest Hours/Fraction"
    fireEvent.click(screen.getByRole("button", { name: "Log Attendance" }));
    const createDialog = screen.getByRole("dialog", { name: "Log Attendance" });
    fireEvent.change(within(createDialog).getByLabelText("Work Date"), {
      target: { value: "2026-12-14" },
    });
    fireEvent.change(within(createDialog).getByLabelText("Time In (optional)"), {
      target: { value: "2026-12-14T08:00" },
    });
    fireEvent.change(within(createDialog).getByLabelText("Time Out (optional)"), {
      target: { value: "2026-12-14T18:30" },
    });
    fireEvent.change(within(createDialog).getByLabelText("Break (minutes)"), {
      target: { value: "30" },
    });
    fireEvent.click(
      within(createDialog).getByRole("button", {
        name: "Suggest Hours/Fraction",
      })
    );

    expect(within(createDialog).getByLabelText("Day Fraction")).toHaveValue(1);
    expect(within(createDialog).getByLabelText("OT Hours")).toHaveValue(2);

    fireEvent.click(
      within(createDialog).getByRole("button", { name: "Save Attendance" })
    );

    await waitFor(() => expect(postPayloads).toHaveLength(1));
    expect(postPayloads[0]).toMatchObject({
      user_id: 10,
      work_date: "2026-12-14",
      time_in: "2026-12-14T00:00:00.000Z",
      time_out: "2026-12-14T10:30:00.000Z",
      break_minutes: 30,
      day_fraction: 1,
      ot_hours: 2,
    });

    // Edit flow
    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit attendance for Ana Santos on 2026-12-14",
      })
    );
    const editDialog = screen.getByRole("dialog", {
      name: "Edit Attendance · Ana Santos",
    });
    fireEvent.click(
      within(editDialog).getByRole("button", { name: "0.5 (Half Day)" })
    );
    fireEvent.change(
      within(editDialog).getByLabelText("Fold Share Override (optional)"),
      { target: { value: "15" } }
    );
    fireEvent.click(
      within(editDialog).getByRole("button", { name: "Save Changes" })
    );

    await waitFor(() => expect(putPayloads).toHaveLength(1));
    expect(putPayloads[0]).toMatchObject({
      day_fraction: 0.5,
      fold_share_override: 15,
    });

    // Delete flow
    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete attendance for Ben Cruz on 2026-12-14",
      })
    );
    const deleteDialog = screen.getByRole("dialog", {
      name: "Delete Attendance Log",
    });
    fireEvent.change(within(deleteDialog).getByLabelText("Reason (optional)"), {
      target: { value: "Duplicate entry" },
    });
    fireEvent.click(
      within(deleteDialog).getByRole("button", { name: "Confirm Delete" })
    );

    await waitFor(() => expect(deletePayloads).toHaveLength(1));
    expect(deletePayloads[0]).toEqual({ reason: "Duplicate entry" });
  });
});

describe("MyAttendance (worker self-service)", () => {
  it("clocks in when no open shift exists, clocks out when open, and displays cross-shop logs", async () => {
    let hasOpenShift = false;
    const clockInBodies = [];
    const clockOutBodies = [];

    const fetchMock = vi.fn((url, options = {}) => {
      const u = String(url);
      const method = (options.method || "GET").toUpperCase();

      if (method === "POST" && u.includes("/attendance/clock-in")) {
        const body = JSON.parse(options.body);
        clockInBodies.push(body);
        hasOpenShift = true;
        return Promise.resolve(
          jsonResponse(201, {
            attendance: {
              id: 200,
              shop_id: 1,
              user_id: 1,
              work_date: "2026-12-14",
              time_in: "2026-12-14T00:00:00.000Z",
              time_out: null,
              break_minutes: 0,
              day_fraction: 1,
              ot_hours: 0,
              source: "worker",
            },
          })
        );
      }

      if (method === "POST" && u.includes("/attendance/clock-out")) {
        const body = JSON.parse(options.body);
        clockOutBodies.push(body);
        hasOpenShift = false;
        return Promise.resolve(
          jsonResponse(200, {
            attendance: {
              id: 200,
              shop_id: 1,
              user_id: 1,
              work_date: "2026-12-14",
              time_in: "2026-12-14T00:00:00.000Z",
              time_out: "2026-12-14T09:00:00.000Z",
              break_minutes: body.break_minutes ?? 0,
              day_fraction: 1,
              ot_hours: 0,
              source: "worker",
            },
            suggestion: { net_hours: 8.5, day_fraction: 1, ot_hours: 0.5 },
          })
        );
      }

      return Promise.resolve(
        jsonResponse(200, {
          from: "2026-12-01",
          to: "2026-12-14",
          open_shift: hasOpenShift
            ? {
                id: 200,
                shop_id: 1,
                shop_name: "Shop 1",
                user_id: 1,
                work_date: "2026-12-14",
                time_in: "2026-12-14T00:00:00.000Z",
                time_out: null,
                break_minutes: 0,
                day_fraction: 1,
                ot_hours: 0,
                source: "worker",
                notes: "Morning open",
              }
            : null,
          logs: [
            {
              id: 199,
              shop_id: 2,
              shop_name: "Branch B",
              user_id: 1,
              work_date: "2026-12-13",
              time_in: "2026-12-13T00:00:00.000Z",
              time_out: "2026-12-13T09:00:00.000Z",
              break_minutes: 60,
              day_fraction: 1,
              ot_hours: 0,
              source: "worker",
              notes: "Covered branch B",
            },
          ],
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<MyAttendance />);

    expect(await screen.findByText("Branch B")).toBeInTheDocument();
    expect(screen.getByText("Active Shop: Shop 1")).toBeInTheDocument();
    expect(screen.getByText("Not Clocked In")).toBeInTheDocument();

    // Clock in
    fireEvent.change(screen.getByLabelText("Notes (optional)"), {
      target: { value: "Morning open" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Clock In" }));

    await waitFor(() => expect(clockInBodies).toHaveLength(1));
    expect(clockInBodies[0]).toEqual({ notes: "Morning open" });

    // Refetch transitions UI to Open Shift & Clock Out form
    const clockOutBtn = await screen.findByRole("button", { name: "Clock Out" });
    expect(screen.getByText(/Shift Open/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Break Minutes"), {
      target: { value: "30" },
    });
    fireEvent.change(screen.getByLabelText("Shift Notes (optional)"), {
      target: { value: "All done" },
    });
    fireEvent.click(clockOutBtn);

    await waitFor(() => expect(clockOutBodies).toHaveLength(1));
    expect(clockOutBodies[0]).toEqual({
      break_minutes: 30,
      notes: "All done",
    });
    expect(
      await screen.findByText(/Clocked out \(1 day, 0\.5 OT hrs\)\./)
    ).toBeInTheDocument();
  });
});
