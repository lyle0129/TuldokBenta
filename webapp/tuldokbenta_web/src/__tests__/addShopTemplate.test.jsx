import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import AddShopModal from "../components/admin/AddShopModal";

const SHOPS = [
  { id: 1, name: "Spincredible Cutcut", slug: "spincredible-cutcut", is_active: true },
  { id: 2, name: "Old Branch", slug: "old-branch", is_active: false },
];

afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
});

describe("AddShopModal catalog template picker", () => {
  it("submits without template fields when Start empty is selected", () => {
    const onSubmit = vi.fn();
    render(
      <AddShopModal
        open
        onClose={vi.fn()}
        onSubmit={onSubmit}
        shops={SHOPS}
        existingSlugs={["spincredible-cutcut", "old-branch"]}
      />
    );

    fireEvent.change(screen.getByLabelText("Shop Name"), {
      target: { value: "New Branch" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create Shop" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [payload] = onSubmit.mock.calls[0];
    expect(payload.name).toBe("New Branch");
    expect(payload.template_shop_id).toBeUndefined();
  });

  it("validates and submits selected template shop options", () => {
    const onSubmit = vi.fn();
    render(
      <AddShopModal
        open
        onClose={vi.fn()}
        onSubmit={onSubmit}
        shops={SHOPS}
        existingSlugs={["spincredible-cutcut", "old-branch"]}
      />
    );

    fireEvent.change(screen.getByLabelText("Shop Name"), {
      target: { value: "Cubao Branch" },
    });
    fireEvent.change(screen.getByLabelText("Catalog Template (optional)"), {
      target: { value: "1" },
    });

    const invBox = screen.getByLabelText("Copy inventory items");
    const stockBox = screen.getByLabelText(
      "Copy current stock counts (otherwise start at 0)"
    );
    const svcBox = screen.getByLabelText("Copy services & commission links");

    expect(invBox).toBeChecked();
    expect(stockBox).not.toBeChecked();
    expect(svcBox).toBeChecked();

    // Unchecking both disables submit and shows alert
    fireEvent.click(invBox);
    fireEvent.click(svcBox);
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Select at least Inventory or Services/i
    );
    expect(screen.getByRole("button", { name: "Create Shop" })).toBeDisabled();

    // Re-enable inventory and copy stock counts
    fireEvent.click(invBox);
    fireEvent.click(screen.getByLabelText("Copy current stock counts (otherwise start at 0)"));
    fireEvent.click(screen.getByRole("button", { name: "Create Shop" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [payload] = onSubmit.mock.calls[0];
    expect(payload).toMatchObject({
      name: "Cubao Branch",
      slug: "cubao-branch",
      template_shop_id: 1,
      copy_inventory: true,
      copy_services: false,
      copy_stock: true,
    });
  });
});
