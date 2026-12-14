import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import AddServiceModal from "../components/services/AddServiceModal";
import EditServiceModal from "../components/services/EditServiceModal";
import ServicesList from "../components/services/ServicesList";

describe("Service fold_count UI", () => {
  it("defaults Fold Count to 0 in AddServiceModal and submits integer fold_count", () => {
    const onSubmit = vi.fn();
    render(<AddServiceModal open onClose={vi.fn()} onSubmit={onSubmit} />);

    const foldInput = screen.getByLabelText("Fold Count");
    expect(foldInput).toHaveValue(0);
    expect(
      screen.getByText(
        "Folds credited per load for worker payroll; leave 0 if not applicable."
      )
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Service Name"), {
      target: { value: "Full Service" },
    });
    fireEvent.change(screen.getByLabelText("Price (₱)"), {
      target: { value: "170" },
    });
    fireEvent.change(foldInput, { target: { value: "2" } });

    fireEvent.click(screen.getByRole("button", { name: "Add Service" }));

    expect(onSubmit).toHaveBeenCalledWith({
      service_name: "Full Service",
      price: 170,
      fold_count: 2,
      freebies: [],
    });
  });

  it("blocks invalid fold_count values in AddServiceModal", () => {
    render(<AddServiceModal open onClose={vi.fn()} onSubmit={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Service Name"), {
      target: { value: "Wash" },
    });
    fireEvent.change(screen.getByLabelText("Price (₱)"), {
      target: { value: "60" },
    });
    fireEvent.change(screen.getByLabelText("Fold Count"), {
      target: { value: "-1" },
    });

    expect(screen.getByRole("button", { name: "Add Service" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Fold Count"), {
      target: { value: "1.5" },
    });
    expect(screen.getByRole("button", { name: "Add Service" })).toBeDisabled();
  });

  it("edits only changed fold_count in EditServiceModal", () => {
    const onSubmit = vi.fn();
    render(
      <EditServiceModal
        service={{
          id: 9,
          service_name: "Fold",
          price: "45.00",
          fold_count: 0,
          freebies: [],
        }}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />
    );

    const foldInput = screen.getByLabelText("Fold Count");
    expect(foldInput).toHaveValue(0);

    fireEvent.change(foldInput, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    expect(onSubmit).toHaveBeenCalledWith(9, { fold_count: 1 });
  });

  it("renders subtle fold badge in ServicesList only when fold_count > 0", () => {
    render(
      <ServicesList
        services={[
          { id: 1, service_name: "Wash", price: 60, fold_count: 0, freebies: [] },
          { id: 2, service_name: "Fold", price: 40, fold_count: 1, freebies: [] },
          {
            id: 3,
            service_name: "Double Fold",
            price: 80,
            fold_count: 2,
            freebies: [],
          },
        ]}
        canReorder={false}
        onMove={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(screen.getByText("1 fold")).toBeInTheDocument();
    expect(screen.getByText("2 folds")).toBeInTheDocument();
    expect(screen.queryByText("0 folds")).toBeNull();
    expect(screen.queryByText("0 fold")).toBeNull();
  });
});
