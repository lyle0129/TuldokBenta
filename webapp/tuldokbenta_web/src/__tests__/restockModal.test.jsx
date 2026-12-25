import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import RestockModal from "../components/inventory/RestockModal";

const ITEM_A = { id: 10, item_name: "[Detergent] Ariel", stock: 10 };
const ITEM_B = { id: 20, item_name: "[Fabcon] Downy", stock: 4 };

afterEach(() => cleanup());

describe("RestockModal", () => {
  it("defaults to By Packs with 6 per pack and submits computed total", () => {
    const onConfirm = vi.fn();
    render(
      <RestockModal item={ITEM_A} onClose={vi.fn()} onConfirm={onConfirm} />
    );

    expect(screen.getByRole("tab", { name: "By Packs" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByLabelText("Items per pack")).toHaveValue(6);
    expect(screen.getByRole("button", { name: "6" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    for (const size of ["7", "12", "14"]) {
      expect(screen.getByRole("button", { name: size })).toBeInTheDocument();
    }

    const submitBtn = screen.getByRole("button", { name: "Add to Stock" });
    expect(submitBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Number of packs"), {
      target: { value: "3" },
    });

    expect(screen.getByText("3 × 6 = +18 units")).toBeInTheDocument();
    expect(screen.getByText("28")).toBeInTheDocument();
    expect(submitBtn).toBeEnabled();

    fireEvent.click(submitBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(ITEM_A.id, 18);
  });

  it("recalculates when changing Items per pack directly or via preset", () => {
    const onConfirm = vi.fn();
    render(
      <RestockModal item={ITEM_A} onClose={vi.fn()} onConfirm={onConfirm} />
    );

    fireEvent.change(screen.getByLabelText("Number of packs"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText("Items per pack"), {
      target: { value: "8" },
    });
    expect(screen.getByText("2 × 8 = +16 units")).toBeInTheDocument();
    expect(screen.getByText("26")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "12" }));
    expect(screen.getByLabelText("Items per pack")).toHaveValue(12);
    expect(screen.getByRole("button", { name: "12" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByText("2 × 12 = +24 units")).toBeInTheDocument();
    expect(screen.getByText("34")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add to Stock" }));
    expect(onConfirm).toHaveBeenCalledWith(ITEM_A.id, 24);
  });

  it("keeps Add to Stock disabled for invalid values in both modes", () => {
    const onConfirm = vi.fn();
    render(
      <RestockModal item={ITEM_A} onClose={vi.fn()} onConfirm={onConfirm} />
    );

    const packsInput = screen.getByLabelText("Number of packs");
    const perPackInput = screen.getByLabelText("Items per pack");
    const submitBtn = screen.getByRole("button", { name: "Add to Stock" });

    for (const bad of ["", "0", "-2", "1.5"]) {
      fireEvent.change(packsInput, { target: { value: bad } });
      expect(submitBtn).toBeDisabled();
    }

    fireEvent.change(packsInput, { target: { value: "2" } });
    for (const bad of ["", "0", "-1", "2.5"]) {
      fireEvent.change(perPackInput, { target: { value: bad } });
      expect(submitBtn).toBeDisabled();
    }

    fireEvent.click(submitBtn);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: "By Units" }));
    const amountInput = screen.getByLabelText("Quantity to add");
    for (const bad of ["", "0", "-2", "1.5"]) {
      fireEvent.change(amountInput, { target: { value: bad } });
      expect(submitBtn).toBeDisabled();
    }
    fireEvent.click(submitBtn);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("supports direct unit entry and quick-add buttons in By Units mode", () => {
    const onConfirm = vi.fn();
    render(
      <RestockModal item={ITEM_A} onClose={vi.fn()} onConfirm={onConfirm} />
    );

    fireEvent.click(screen.getByRole("tab", { name: "By Units" }));
    expect(screen.getByRole("tab", { name: "By Units" })).toHaveAttribute(
      "aria-selected",
      "true"
    );

    fireEvent.click(screen.getByRole("button", { name: "+6" }));
    fireEvent.click(screen.getByRole("button", { name: "+1" }));
    expect(screen.getByLabelText("Quantity to add")).toHaveValue(7);
    expect(screen.getByText("17")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Quantity to add"), {
      target: { value: "15" },
    });
    expect(screen.getByText("25")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add to Stock" }));
    expect(onConfirm).toHaveBeenCalledWith(ITEM_A.id, 15);
  });

  it("resets mode, packs, and items per pack when reopened on a different item", () => {
    const { rerender } = render(
      <RestockModal item={ITEM_A} onClose={vi.fn()} onConfirm={vi.fn()} />
    );

    fireEvent.change(screen.getByLabelText("Number of packs"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "14" }));
    fireEvent.click(screen.getByRole("tab", { name: "By Units" }));
    fireEvent.change(screen.getByLabelText("Quantity to add"), {
      target: { value: "9" },
    });

    rerender(
      <RestockModal item={ITEM_B} onClose={vi.fn()} onConfirm={vi.fn()} />
    );

    expect(screen.getByRole("tab", { name: "By Packs" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(screen.getByLabelText("Number of packs")).toHaveValue(null);
    expect(screen.getByLabelText("Items per pack")).toHaveValue(6);
    expect(screen.getByRole("button", { name: "Add to Stock" })).toBeDisabled();
  });
});
