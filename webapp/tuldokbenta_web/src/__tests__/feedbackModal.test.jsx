import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  FeedbackProvider,
  SUCCESS_AUTO_DISMISS_MS,
  useFeedback,
} from "../context/FeedbackContext";
import ListSales from "../components/open-sales/ListSales";
import { renderWithQuery } from "./utils/renderWithQuery.jsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const Trigger = () => {
  const { showSuccess, showError } = useFeedback();
  return (
    <div>
      <button
        type="button"
        onClick={() => showSuccess("Invoice #INV-0001 saved.", "Sale Opened")}
      >
        Trigger Success
      </button>
      <button
        type="button"
        onClick={() => showError("Insufficient stock for Ariel.", "Payment Failed")}
      >
        Trigger Error
      </button>
    </div>
  );
};

describe("FeedbackProvider & ActionFeedbackModal", () => {
  it("shows a success modal with role='status', auto-dismisses after 2s, and closes on OK or Escape", () => {
    vi.useFakeTimers();
    render(
      <FeedbackProvider>
        <Trigger />
      </FeedbackProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Trigger Success" }));
    const status = screen.getByRole("status");
    expect(within(status).getByText("Sale Opened")).toBeInTheDocument();
    expect(
      within(status).getByText("Invoice #INV-0001 saved.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(SUCCESS_AUTO_DISMISS_MS - 1);
    });
    expect(screen.getByRole("status")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole("status")).toBeNull();

    // Immediate dismiss via OK
    fireEvent.click(screen.getByRole("button", { name: "Trigger Success" }));
    fireEvent.click(
      within(screen.getByRole("status")).getByRole("button", { name: "OK" })
    );
    expect(screen.queryByRole("status")).toBeNull();

    // Immediate dismiss via Escape
    fireEvent.click(screen.getByRole("button", { name: "Trigger Success" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows a persistent error modal with role='alertdialog' that only closes when dismissed", () => {
    vi.useFakeTimers();
    render(
      <FeedbackProvider>
        <Trigger />
      </FeedbackProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Trigger Error" }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText("Payment Failed")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Insufficient stock for Ariel.")
    ).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "OK" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("returns safe no-op functions when useFeedback is called outside FeedbackProvider", () => {
    expect(() => render(<Trigger />)).not.toThrow();
    expect(() =>
      fireEvent.click(screen.getByRole("button", { name: "Trigger Success" }))
    ).not.toThrow();
    expect(() =>
      fireEvent.click(screen.getByRole("button", { name: "Trigger Error" }))
    ).not.toThrow();
  });
});

describe("ListSales feedback modal integration", () => {
  const sampleSale = {
    id: 42,
    invoice_number: "INV-0042",
    customer_name: "Maria",
    created_at: "2026-12-25T01:00:00.000Z",
    items: [{ type: "service", service_name: "Full Service", qty: 1, price: 170 }],
  };

  it("shows failure modal when Pay or Delete returns ok: false and success modal when ok: true", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => {
        if (String(url).includes("/payment-methods")) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ id: 1, code: "CASH", label: "Cash", is_active: true }],
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      })
    );

    const paySale = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, message: "Sale already closed" })
      .mockResolvedValueOnce({ ok: true });
    const deleteOpenSale = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, message: "Cannot delete sale" })
      .mockResolvedValueOnce({ ok: true });

    renderWithQuery(
      <ListSales
        openSales={[sampleSale]}
        updateOpenSale={vi.fn(async () => ({ ok: true }))}
        paySale={paySale}
        deleteOpenSale={deleteOpenSale}
        inventory={[]}
        services={[]}
      />
    );

    // Pay failure -> red alertdialog
    fireEvent.click(screen.getByRole("button", { name: "Pay" }));
    const payDialog = await screen.findByRole("dialog");
    const methodSelect = await within(payDialog).findByRole("combobox");
    await waitFor(() =>
      expect(within(methodSelect).getByRole("option", { name: "Cash" })).toBeInTheDocument()
    );
    fireEvent.change(methodSelect, { target: { value: "CASH" } });
    fireEvent.click(
      within(payDialog).getByRole("button", { name: "Confirm Payment" })
    );

    const payError = await screen.findByRole("alertdialog");
    expect(within(payError).getByText("Payment Failed")).toBeInTheDocument();
    expect(within(payError).getByText("Sale already closed")).toBeInTheDocument();
    fireEvent.click(within(payError).getByRole("button", { name: "OK" }));

    // Pay success -> green status modal
    fireEvent.click(screen.getByRole("button", { name: "Pay" }));
    const payDialog2 = await screen.findByRole("dialog");
    const methodSelect2 = await within(payDialog2).findByRole("combobox");
    fireEvent.change(methodSelect2, { target: { value: "CASH" } });
    fireEvent.click(
      within(payDialog2).getByRole("button", { name: "Confirm Payment" })
    );

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        /Invoice #INV-0042 marked as paid\./
      )
    );
    fireEvent.click(
      within(screen.getByRole("status")).getByRole("button", { name: "OK" })
    );

    // Delete failure -> red alertdialog
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const deleteDialog = await screen.findByRole("dialog");
    fireEvent.change(
      within(deleteDialog).getByLabelText("Type delete to confirm"),
      { target: { value: "delete" } }
    );
    fireEvent.click(
      within(deleteDialog).getByRole("button", { name: "Delete Permanently" })
    );

    const deleteError = await screen.findByRole("alertdialog");
    expect(within(deleteError).getByText("Delete Failed")).toBeInTheDocument();
    expect(within(deleteError).getByText("Cannot delete sale")).toBeInTheDocument();
    fireEvent.click(within(deleteError).getByRole("button", { name: "OK" }));

    // Delete success -> green status modal
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const deleteDialog2 = await screen.findByRole("dialog");
    fireEvent.change(
      within(deleteDialog2).getByLabelText("Type delete to confirm"),
      { target: { value: "delete" } }
    );
    fireEvent.click(
      within(deleteDialog2).getByRole("button", { name: "Delete Permanently" })
    );

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        /Invoice #INV-0042 moved to Recently Deleted\./
      )
    );
  });
});
