import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Store } from "lucide-react";
import { Select } from "../components/ui";

afterEach(() => {
  document.body.style.overflow = "";
  Object.defineProperty(window, "innerWidth", {
    writable: true,
    configurable: true,
    value: 1024,
  });
});

describe("Select UI primitive", () => {
  it("renders an accessible native combobox with custom hidden chevron and forwards events", () => {
    const onChange = vi.fn();
    render(
      <label>
        Payment Method
        <Select id="pay-method" value="cash" onChange={onChange} required>
          <option value="cash">Cash</option>
          <option value="gcash">GCash</option>
        </Select>
      </label>
    );

    const select = screen.getByRole("combobox", { name: "Payment Method" });
    expect(select).toHaveValue("cash");
    expect(select).toBeRequired();
    expect(select.className).toContain("appearance-none");
    expect(select.className).toContain("text-base sm:text-sm");

    const chevron = select.parentElement.querySelector("svg");
    expect(chevron).not.toBeNull();
    expect(chevron.parentElement).toHaveAttribute("aria-hidden", "true");

    fireEvent.change(select, { target: { value: "gcash" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("supports size, tone, fullWidth, disabled, and leadingIcon props", () => {
    render(
      <Select
        aria-label="Shop"
        size="xs"
        tone="subtle"
        fullWidth={false}
        disabled
        leadingIcon={<Store size={14} data-testid="lead-icon" />}
      >
        <option value="1">Main</option>
      </Select>
    );

    const select = screen.getByRole("combobox", { name: "Shop" });
    expect(select).toBeDisabled();
    expect(select.className).toContain("min-h-9");
    expect(select.className).toContain("bg-gray-100");
    expect(select.className).toContain("pl-8");
    expect(select.parentElement.className).toContain("inline-block");
    expect(screen.getByTestId("lead-icon")).toBeInTheDocument();
  });

  it("applies semantic focus tones", () => {
    const { rerender } = render(
      <Select aria-label="Tone check" tone="warning">
        <option value="">Select</option>
      </Select>
    );
    expect(screen.getByRole("combobox").className).toContain("border-amber-400");

    rerender(
      <Select aria-label="Tone check" tone="purple">
        <option value="">Select</option>
      </Select>
    );
    expect(screen.getByRole("combobox").className).toContain("focus:border-purple-500");

    rerender(
      <Select aria-label="Tone check" tone="green">
        <option value="">Select</option>
      </Select>
    );
    expect(screen.getByRole("combobox").className).toContain("focus:border-emerald-500");
  });

  it("opens custom desktop popover on trigger click, selects option, and closes", () => {
    const onChange = vi.fn();
    const Wrapper = () => {
      const [val, setVal] = useState("cash");
      return (
        <Select
          aria-label="Payment"
          value={val}
          onChange={(e) => {
            setVal(e.target.value);
            onChange(e.target.value);
          }}
        >
          <option value="cash">Cash</option>
          <option value="gcash">GCash</option>
          <option value="card" disabled>
            Card (Unavailable)
          </option>
        </Select>
      );
    };

    render(<Wrapper />);
    fireEvent.click(screen.getByTestId("select-trigger-overlay"));

    const listbox = screen.getByRole("listbox", { name: "Payment" });
    expect(within(listbox).getByRole("option", { name: "Cash" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    // Disabled option is unselectable and leaves menu open
    fireEvent.click(
      within(listbox).getByRole("option", { name: "Card (Unavailable)" })
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    // Enabled option updates value and closes menu
    fireEvent.click(within(listbox).getByRole("option", { name: "GCash" }));
    expect(onChange).toHaveBeenCalledWith("gcash");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("combobox")).toHaveValue("gcash");
  });

  it("stops Escape propagation so parent modals stay open", () => {
    const parentKeyDown = vi.fn();
    document.addEventListener("keydown", parentKeyDown);

    try {
      render(
        <Select aria-label="Method" value="cash" onChange={() => {}}>
          <option value="cash">Cash</option>
          <option value="gcash">GCash</option>
        </Select>
      );

      fireEvent.click(screen.getByTestId("select-trigger-overlay"));
      expect(screen.getByRole("listbox")).toBeInTheDocument();

      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(parentKeyDown).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", parentKeyDown);
    }
  });

  it("shows search input when 8 or more options exist and filters live", () => {
    const items = [
      "Ariel",
      "Breeze",
      "Champion",
      "Downy Pink",
      "Downy Blue",
      "Plastic",
      "Surf",
      "Tide",
    ];
    render(
      <Select aria-label="Item" value="Ariel" onChange={() => {}}>
        {items.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </Select>
    );

    fireEvent.click(screen.getByTestId("select-trigger-overlay"));
    const search = screen.getByLabelText("Filter options");
    fireEvent.change(search, { target: { value: "downy" } });

    const listbox = screen.getByRole("listbox");
    expect(within(listbox).getAllByRole("option")).toHaveLength(2);
    expect(within(listbox).getByRole("option", { name: "Downy Pink" })).toBeInTheDocument();
    expect(within(listbox).getByRole("option", { name: "Downy Blue" })).toBeInTheDocument();
  });

  it("opens with ArrowDown and selects next enabled option with keyboard", () => {
    const onChange = vi.fn();
    render(
      <Select aria-label="Status" value="draft" onChange={(e) => onChange(e.target.value)}>
        <option value="draft">Draft</option>
        <option value="blocked" disabled>
          Blocked
        </option>
        <option value="paid">Paid</option>
      </Select>
    );

    const select = screen.getByRole("combobox");
    fireEvent.keyDown(select, { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    // Skips disabled "Blocked" option and lands on "Paid"
    fireEvent.keyDown(document, { key: "ArrowDown" });
    fireEvent.keyDown(document, { key: "Enter" });

    expect(onChange).toHaveBeenCalledWith("paid");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("opens an anchored popover without backdrop blur or scroll lock for short lists on mobile", () => {
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 375,
    });

    render(
      <div>
        <label htmlFor="mobile-short">Free Plastic item</label>
        <Select id="mobile-short" value="plastic" onChange={() => {}}>
          <option value="">-- Select --</option>
          <option value="plastic">Plastic (Stock: 109)</option>
        </Select>
      </div>
    );

    fireEvent.click(screen.getByTestId("select-trigger-overlay"));

    expect(
      screen.getByRole("listbox", { name: "Free Plastic item" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
  });

  it("opens an upper-centered searchable dialog and locks body scroll for long lists (8+) on mobile", () => {
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 375,
    });

    const items = [
      "Ariel",
      "Breeze",
      "Champion",
      "Downy Pink",
      "Downy Blue",
      "Plastic",
      "Surf",
      "Tide",
    ];

    render(
      <div>
        <label htmlFor="mobile-long">Inventory Item</label>
        <Select id="mobile-long" value="Ariel" onChange={() => {}}>
          {items.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </Select>
      </div>
    );

    fireEvent.click(screen.getByTestId("select-trigger-overlay"));

    const dialog = screen.getByRole("dialog", { name: "Inventory Item" });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Filter options")).toBeInTheDocument();
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.click(within(dialog).getByRole("button", { name: "Close options" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
  });
});
