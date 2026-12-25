import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import FreebieEditor from "../components/open-sales/FreebieEditor";

const INVENTORY = [
  { id: 1, item_name: "[Detergent] Ariel", item_classification: "Detergent" },
  { id: 2, item_name: "[Detergent] Breeze", item_classification: "Detergent" },
];

afterEach(() => cleanup());

describe("FreebieEditor slot limit enforcement", () => {
  it("disables every + button and hides Claim button when 2 different items exhaust 2 slots", () => {
    render(
      <FreebieEditor
        slots={2}
        inventory={INVENTORY}
        freebies={[
          {
            classification: "Detergent",
            choices: [
              { item: "[Detergent] Ariel", qty: 1 },
              { item: "[Detergent] Breeze", qty: 1 },
            ],
          },
        ]}
        onAddChoice={vi.fn()}
        onChangeItem={vi.fn()}
        onChangeQty={vi.fn()}
        onRemoveChoice={vi.fn()}
      />
    );

    expect(screen.getByText("All claimed")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "+ Claim Detergent" })
    ).toBeNull();

    const increaseButtons = screen.getAllByRole("button", {
      name: "Claim one more free Detergent",
    });
    expect(increaseButtons).toHaveLength(2);
    expect(increaseButtons[0]).toBeDisabled();
    expect(increaseButtons[1]).toBeDisabled();

    const qtyInputs = screen.getAllByLabelText("Free Detergent quantity");
    expect(qtyInputs[0]).toHaveAttribute("max", "1");
    expect(qtyInputs[1]).toHaveAttribute("max", "1");
  });

  it("enables + buttons up to remaining per-row budget when slots are still available", () => {
    render(
      <FreebieEditor
        slots={3}
        inventory={INVENTORY}
        freebies={[
          {
            classification: "Detergent",
            choices: [
              { item: "[Detergent] Ariel", qty: 1 },
              { item: "[Detergent] Breeze", qty: 1 },
            ],
          },
        ]}
        onAddChoice={vi.fn()}
        onChangeItem={vi.fn()}
        onChangeQty={vi.fn()}
        onRemoveChoice={vi.fn()}
      />
    );

    expect(screen.getByText("1 left to claim")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "+ Claim Detergent" })
    ).toBeInTheDocument();

    const increaseButtons = screen.getAllByRole("button", {
      name: "Claim one more free Detergent",
    });
    expect(increaseButtons[0]).toBeEnabled();
    expect(increaseButtons[1]).toBeEnabled();

    const qtyInputs = screen.getAllByLabelText("Free Detergent quantity");
    expect(qtyInputs[0]).toHaveAttribute("max", "2");
    expect(qtyInputs[1]).toHaveAttribute("max", "2");
  });

  it("shows an Over limit alert and disables + buttons if state exceeds slots", () => {
    render(
      <FreebieEditor
        slots={2}
        inventory={INVENTORY}
        freebies={[
          {
            classification: "Detergent",
            choices: [
              { item: "[Detergent] Ariel", qty: 2 },
              { item: "[Detergent] Breeze", qty: 1 },
            ],
          },
        ]}
        onAddChoice={vi.fn()}
        onChangeItem={vi.fn()}
        onChangeQty={vi.fn()}
        onRemoveChoice={vi.fn()}
      />
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Over limit by 1");
    const increaseButtons = screen.getAllByRole("button", {
      name: "Claim one more free Detergent",
    });
    expect(increaseButtons[0]).toBeDisabled();
    expect(increaseButtons[1]).toBeDisabled();
  });
});
