import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { renderWithQuery } from "./utils/renderWithQuery.jsx";
import { clearSession } from "../utils/session";
import {
  fromManilaDateTimeLocal,
  manilaMonthString,
  monthDateRange,
  suggestShiftMetrics,
  toManilaDateTimeLocal,
} from "../hooks/useAttendance";
import Attendance from "../pages/Attendance";
import MyAttendance from "../pages/MyAttendance";
import TimeClock from "../pages/TimeClock";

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
      await screen.findByText(/No services have commissions configured yet/i)
    ).toBeInTheDocument();

    // Switch from default Calendar view to List view
    fireEvent.click(screen.getByRole("button", { name: "List" }));

    const table = await screen.findByRole("table");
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

  it("renders Collective, Per Shop, and Per Employee calendar views with cross-shop create, edit, and delete", async () => {
    const month = manilaMonthString();
    const range = monthDateRange(month);
    const day14 = `${month}-14`;
    const day15 = `${month}-15`;

    const postPayloads = [];
    const putPayloads = [];
    const deleteUrls = [];

    const shops = [
      { id: 1, name: "Main Branch" },
      { id: 2, name: "West Branch" },
    ];
    const workers = [
      { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
      { user_id: 11, username: "ben", full_name: "Ben Cruz", role: "worker", is_active: true },
    ];
    const logs = [
      {
        id: 201,
        shop_id: 1,
        shop_name: "Main Branch",
        user_id: 10,
        username: "ana",
        full_name: "Ana Santos",
        work_date: day14,
        time_in: `${day14}T00:00:00.000Z`,
        time_out: `${day14}T09:00:00.000Z`,
        break_minutes: 60,
        day_fraction: 1,
        ot_hours: 0,
        fold_share_override: null,
        source: "worker",
        notes: "Morning shift",
        shop_day_folds: 20,
        on_duty_count: 1,
        auto_fold_share: 20,
        effective_fold_share: 20,
      },
      {
        id: 202,
        shop_id: 2,
        shop_name: "West Branch",
        user_id: 10,
        username: "ana",
        full_name: "Ana Santos",
        work_date: day15,
        time_in: `${day15}T00:00:00.000Z`,
        time_out: `${day15}T04:00:00.000Z`,
        break_minutes: 0,
        day_fraction: 0.5,
        ot_hours: 1,
        fold_share_override: null,
        source: "manager",
        notes: "Cover West",
        shop_day_folds: 10,
        on_duty_count: 1,
        auto_fold_share: 10,
        effective_fold_share: 10,
      },
      {
        id: 203,
        shop_id: 2,
        shop_name: "West Branch",
        user_id: 11,
        username: "ben",
        full_name: "Ben Cruz",
        work_date: day14,
        time_in: null,
        time_out: null,
        break_minutes: 0,
        day_fraction: 1,
        ot_hours: 0,
        fold_share_override: null,
        source: "manager",
        notes: null,
        shop_day_folds: 15,
        on_duty_count: 1,
        auto_fold_share: 15,
        effective_fold_share: 15,
      },
    ];

    const fetchMock = vi.fn((url, options = {}) => {
      const u = String(url);
      const method = (options.method || "GET").toUpperCase();

      if (method === "POST" && u.endsWith("/attendance")) {
        const body = JSON.parse(options.body);
        postPayloads.push(body);
        return Promise.resolve(
          jsonResponse(201, { attendance: { id: 299, ...body } })
        );
      }
      if (method === "PUT" && u.includes("/attendance/202")) {
        const body = JSON.parse(options.body);
        putPayloads.push(body);
        return Promise.resolve(
          jsonResponse(200, { attendance: { ...logs[1], ...body } })
        );
      }
      if (method === "DELETE" && u.includes("/attendance/202")) {
        deleteUrls.push(u);
        return Promise.resolve(jsonResponse(200, { deleted: true, id: 202 }));
      }

      return Promise.resolve(
        jsonResponse(200, {
          from: range.from,
          to: range.to,
          scope: "all",
          shops,
          has_fold_services: true,
          workers,
          daily_folds: {
            [day14]: {
              work_date: day14,
              shop_day_folds: 35,
              on_duty_count: 2,
              auto_fold_share: null,
            },
          },
          daily_folds_by_shop: {
            [`1:${day14}`]: {
              shop_id: 1,
              work_date: day14,
              shop_day_folds: 20,
              on_duty_count: 1,
              auto_fold_share: 20,
            },
            [`2:${day14}`]: {
              shop_id: 2,
              work_date: day14,
              shop_day_folds: 15,
              on_duty_count: 1,
              auto_fold_share: 15,
            },
            [`2:${day15}`]: {
              shop_id: 2,
              work_date: day15,
              shop_day_folds: 10,
              on_duty_count: 1,
              auto_fold_share: 10,
            },
          },
          logs,
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<Attendance />);

    // Default Collective calendar renders both shops' legend and chips
    const grid = await screen.findByTestId("attendance-calendar-grid");
    const legend = screen.getByLabelText("Shop color legend");
    expect(within(legend).getByText("Main Branch")).toBeInTheDocument();
    expect(within(legend).getByText("West Branch")).toBeInTheDocument();

    expect(
      within(grid).getByRole("button", {
        name: `Edit attendance for Ana Santos at Main Branch on ${day14}`,
      })
    ).toBeInTheDocument();
    expect(
      within(grid).getByRole("button", {
        name: `Edit attendance for Ben Cruz at West Branch on ${day14}`,
      })
    ).toBeInTheDocument();

    // Switch to Per Shop (active shop is 1 -> Main Branch)
    fireEvent.click(screen.getByRole("tab", { name: "Per Shop" }));
    expect(
      within(grid).getByRole("button", {
        name: `Edit attendance for Ana Santos at Main Branch on ${day14}`,
      })
    ).toBeInTheDocument();
    expect(
      within(grid).queryByRole("button", {
        name: `Edit attendance for Ben Cruz at West Branch on ${day14}`,
      })
    ).toBeNull();

    // Switch to Per Employee (defaults to Ana Santos -> shows both shops!)
    fireEvent.click(screen.getByRole("tab", { name: "Per Employee" }));
    expect(
      within(grid).getByRole("button", {
        name: `Edit attendance for Ana Santos at Main Branch on ${day14}`,
      })
    ).toBeInTheDocument();
    const westAnaChip = within(grid).getByRole("button", {
      name: `Edit attendance for Ana Santos at West Branch on ${day15}`,
    });
    expect(westAnaChip).toBeInTheDocument();
    expect(
      within(grid).queryByRole("button", {
        name: `Edit attendance for Ben Cruz at West Branch on ${day14}`,
      })
    ).toBeNull();

    // Click West Branch chip -> Edit Attendance sends shop_id: 2
    fireEvent.click(westAnaChip);
    const editDialog = screen.getByRole("dialog", {
      name: "Edit Attendance · Ana Santos",
    });
    expect(within(editDialog).getByLabelText("Shop")).toBeDisabled();
    expect(within(editDialog).getByLabelText("Shop")).toHaveValue("2");
    const dayFractionInput = within(editDialog).getByLabelText("Day Fraction");
    const otInput = within(editDialog).getByLabelText("OT Hours");
    expect(dayFractionInput).toHaveAttribute("step", "0.01");
    expect(otInput).toHaveAttribute("step", "0.01");
    fireEvent.change(otInput, { target: { value: "1.95" } });
    expect(otInput.checkValidity()).toBe(true);
    fireEvent.change(otInput, {
      target: { value: "2" },
    });
    fireEvent.click(
      within(editDialog).getByRole("button", { name: "Save Changes" })
    );

    await waitFor(() => expect(putPayloads).toHaveLength(1));
    expect(putPayloads[0]).toMatchObject({ shop_id: 2, ot_hours: 2 });

    // Click "+" on day 14 -> Log Attendance prefilled with date & allows choosing West Branch
    fireEvent.click(
      within(grid).getByRole("button", {
        name: `Log attendance on ${day14}`,
      })
    );
    const createDialog = screen.getByRole("dialog", { name: "Log Attendance" });
    expect(within(createDialog).getByLabelText("Work Date")).toHaveValue(day14);
    expect(within(createDialog).getByLabelText("Worker")).toHaveValue("10");
    expect(within(createDialog).getByLabelText("Break (minutes)")).toHaveValue(60);
    fireEvent.change(within(createDialog).getByLabelText("Shop"), {
      target: { value: "2" },
    });
    fireEvent.click(
      within(createDialog).getByRole("button", { name: "Save Attendance" })
    );

    await waitFor(() => expect(postPayloads).toHaveLength(1));
    expect(postPayloads[0]).toMatchObject({
      shop_id: 2,
      user_id: 10,
      work_date: day14,
      break_minutes: 60,
    });

    // Click West Branch chip -> click Delete button in Edit footer -> sends shop_id=2
    fireEvent.click(westAnaChip);
    const editDialog2 = screen.getByRole("dialog", {
      name: "Edit Attendance · Ana Santos",
    });
    fireEvent.click(within(editDialog2).getByRole("button", { name: "Delete" }));
    const deleteDialog = screen.getByRole("dialog", {
      name: "Delete Attendance Log",
    });
    fireEvent.click(
      within(deleteDialog).getByRole("button", { name: "Confirm Delete" })
    );

    await waitFor(() => expect(deleteUrls).toHaveLength(1));
    expect(deleteUrls[0]).toContain("/attendance/202?shop_id=2");
  });

  it("renders compact 7-column mobile calendar grid and opens day detail modal on tap", async () => {
    const month = manilaMonthString();
    const range = monthDateRange(month);
    const day14 = `${month}-14`;
    const day15 = `${month}-15`;

    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(200, {
            from: range.from,
            to: range.to,
            scope: "all",
            shops: [
              { id: 1, name: "Main Branch" },
              { id: 2, name: "West Branch" },
            ],
            has_fold_services: true,
            workers: [
              { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
            ],
            daily_folds: {},
            daily_folds_by_shop: {},
            logs: [
              {
                id: 301,
                shop_id: 1,
                shop_name: "Main Branch",
                user_id: 10,
                username: "ana",
                full_name: "Ana Santos",
                work_date: day14,
                time_in: `${day14}T00:00:00.000Z`,
                time_out: `${day14}T09:00:00.000Z`,
                break_minutes: 60,
                day_fraction: 1,
                ot_hours: 0,
                fold_share_override: null,
                source: "worker",
                notes: "Mobile tap log",
                shop_day_folds: 10,
                on_duty_count: 1,
                auto_fold_share: 10,
                effective_fold_share: 10,
              },
            ],
          })
        )
      )
    );

    renderWithQuery(<Attendance />);

    const mobileGrid = await screen.findByTestId("attendance-calendar-mobile-grid");
    fireEvent.click(
      within(mobileGrid).getByRole("button", {
        name: `View attendance on ${day14}`,
      })
    );

    const populatedDialog = screen.getByRole("dialog", {
      name: `Attendance · ${day14}`,
    });
    expect(within(populatedDialog).getByText("Ana Santos")).toBeInTheDocument();
    expect(within(populatedDialog).getByText("Main Branch")).toBeInTheDocument();
    expect(within(populatedDialog).getByText("Mobile tap log")).toBeInTheDocument();
    expect(
      within(populatedDialog).getByRole("button", {
        name: `Log Attendance for ${day14}`,
      })
    ).toBeInTheDocument();
    fireEvent.click(within(populatedDialog).getAllByRole("button", { name: "Close" })[0]);

    fireEvent.click(
      within(mobileGrid).getByRole("button", {
        name: `View attendance on ${day15}`,
      })
    );
    const emptyDialog = screen.getByRole("dialog", {
      name: `Attendance · ${day15}`,
    });
    expect(
      within(emptyDialog).getByText("No attendance logs for this date.")
    ).toBeInTheDocument();
    expect(
      within(emptyDialog).getByRole("button", {
        name: `Log Attendance for ${day15}`,
      })
    ).toBeInTheDocument();
  });
});

describe("MyAttendance (read-only personal attendance history)", () => {
  it("displays cross-shop attendance history and totals without Clock In or Clock Out controls", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        jsonResponse(200, {
          from: "2026-12-01",
          to: "2026-12-14",
          open_shift: null,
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
              ot_hours: 1.5,
              source: "worker",
              notes: "Covered branch B",
            },
          ],
        })
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<MyAttendance />);

    expect(await screen.findByText("Branch B")).toBeInTheDocument();
    expect(screen.getByText("Covered branch B")).toBeInTheDocument();
    expect(screen.getByText("1.5h OT")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clock In" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clock Out" })).toBeNull();
  });
});

describe("TimeClock (shop kiosk one-tap clock in & out)", () => {
  it("lists workers, clocks a worker in with user_id, and clocks out with break_minutes", async () => {
    let clockedIn = false;
    const clockInBodies = [];
    const clockOutBodies = [];

    const fetchMock = vi.fn((url, options = {}) => {
      const u = String(url);
      const method = (options.method || "GET").toUpperCase();

      if (method === "POST" && u.includes("/attendance/clock-in")) {
        const body = JSON.parse(options.body);
        clockInBodies.push(body);
        clockedIn = true;
        return Promise.resolve(
          jsonResponse(201, {
            attendance: {
              id: 301,
              shop_id: 1,
              user_id: body.user_id,
              username: "ana",
              full_name: "Ana Santos",
              work_date: "2026-12-14",
              time_in: "2026-12-14T00:00:00.000Z",
              time_out: null,
              break_minutes: 0,
              day_fraction: 1,
              ot_hours: 0,
              source: "worker",
              notes: body.notes ?? null,
            },
          })
        );
      }

      if (method === "POST" && u.includes("/attendance/clock-out")) {
        const body = JSON.parse(options.body);
        clockOutBodies.push(body);
        clockedIn = false;
        return Promise.resolve(
          jsonResponse(200, {
            attendance: {
              id: 301,
              shop_id: 1,
              user_id: body.user_id,
              username: "ana",
              full_name: "Ana Santos",
              work_date: "2026-12-14",
              time_in: "2026-12-14T00:00:00.000Z",
              time_out: "2026-12-14T09:30:00.000Z",
              break_minutes: body.break_minutes ?? 0,
              day_fraction: 1,
              ot_hours: 1,
              source: "worker",
            },
            suggestion: { net_hours: 9, day_fraction: 1, ot_hours: 1 },
          })
        );
      }

      return Promise.resolve(
        jsonResponse(200, {
          today: "2026-12-14",
          workers: [
            { user_id: 10, username: "ana", full_name: "Ana Santos", is_active: true },
            { user_id: 11, username: "ben", full_name: "Ben Cruz", is_active: true },
          ],
          logs: clockedIn
            ? [
                {
                  id: 301,
                  shop_id: 1,
                  user_id: 10,
                  username: "ana",
                  full_name: "Ana Santos",
                  work_date: "2026-12-14",
                  time_in: "2026-12-14T00:00:00.000Z",
                  time_out: null,
                  break_minutes: 0,
                  day_fraction: 1,
                  ot_hours: 0,
                  source: "worker",
                  notes: "Opening",
                },
              ]
            : [],
        })
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithQuery(<TimeClock />);

    const anaClockInBtn = await screen.findByRole("button", {
      name: "Clock in Ana Santos",
    });
    expect(
      screen.getByRole("button", { name: "Clock in Ben Cruz" })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Optional Shift Note"), {
      target: { value: "Opening" },
    });
    fireEvent.click(anaClockInBtn);

    await waitFor(() => expect(clockInBodies).toHaveLength(1));
    expect(clockInBodies[0]).toEqual({ user_id: 10, notes: "Opening" });
    expect(
      await screen.findByText("Ana Santos clocked in.")
    ).toBeInTheDocument();

    const anaClockOutBtn = await screen.findByRole("button", {
      name: "Clock out Ana Santos",
    });
    const breakInput = screen.getByLabelText("Break minutes for Ana Santos");
    expect(breakInput).toHaveValue(60);
    fireEvent.change(breakInput, {
      target: { value: "30" },
    });
    fireEvent.click(anaClockOutBtn);

    await waitFor(() => expect(clockOutBodies).toHaveLength(1));
    expect(clockOutBodies[0]).toEqual({ user_id: 10, break_minutes: 30 });
    expect(
      await screen.findByText(/Ana Santos clocked out \(1 day, 1 OT hrs\)\./)
    ).toBeInTheDocument();
  });

  it("shows clear notice when account is not configured for Time Clock", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(200, {
            today: "2026-12-14",
            kiosk_configured: false,
            workers: [],
            logs: [],
          })
        )
      )
    );

    renderWithQuery(<TimeClock />);
    expect(
      await screen.findByText(/This account is not configured to clock in workers/i)
    ).toBeInTheDocument();
  });

  it("paginates Attendance list view at 20 logs per page", async () => {
    const workers = [
      { user_id: 10, username: "ana", full_name: "Ana Santos", role: "worker", is_active: true },
    ];
    const logs = Array.from({ length: 25 }, (_, i) => ({
      id: 500 + i,
      shop_id: 1,
      user_id: 10,
      username: "ana",
      full_name: "Ana Santos",
      work_date: `2026-12-${String((i % 28) + 1).padStart(2, "0")}`,
      time_in: null,
      time_out: null,
      break_minutes: 60,
      day_fraction: 1,
      ot_hours: 0,
      fold_share_override: null,
      source: "manager",
      notes: `Shift note #${i + 1}`,
      shop_day_folds: 0,
      on_duty_count: 1,
      auto_fold_share: 0,
      effective_fold_share: 0,
    }));

    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(200, {
            from: "2026-12-01",
            to: "2026-12-28",
            has_fold_services: true,
            workers,
            daily_folds: {},
            logs,
          })
        )
      )
    );

    renderWithQuery(<Attendance />);
    await screen.findByRole("button", { name: "List" });
    fireEvent.click(screen.getByRole("button", { name: "List" }));

    expect(await screen.findByText("Showing 1–20 of 25")).toBeInTheDocument();
    expect(screen.getAllByText("Shift note #1").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("Shift note #21")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
    expect(await screen.findByText("Showing 21–25 of 25")).toBeInTheDocument();
    expect(screen.getAllByText("Shift note #21").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("Shift note #1")).toBeNull();
  });
});
