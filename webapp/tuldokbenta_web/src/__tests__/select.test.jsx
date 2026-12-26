import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Store } from "lucide-react";
import { Select } from "../components/ui";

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
});
