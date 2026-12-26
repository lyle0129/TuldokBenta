import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { BleProvider } from "../context/BleContext";
import { usePrintRouter } from "../hooks/usePrintRouter";
import { printInvoice } from "../utils/printInvoice";

vi.mock("../utils/printInvoice", () => ({
  printInvoice: vi.fn(),
}));

const originalNavigator = globalThis.navigator;

const SAMPLE_SALE = {
  invoice_number: "INV-0042",
  items: [{ type: "service", service_name: "Wash", price: 120, qty: 1 }],
};

const SAMPLE_SHOP = {
  name: "Spincredible",
  receipt_paper_width_mm: 58,
  receipt_footer: "Thank you!",
};

function stubBluetooth(requestDevice) {
  const nav = { ...originalNavigator, bluetooth: { requestDevice } };
  vi.stubGlobal("navigator", nav);
  vi.stubGlobal("isSecureContext", true);
}

function createFakeDevice() {
  const writeValueWithoutResponse = vi.fn().mockResolvedValue(undefined);
  const gatt = {
    connected: false,
    connect: vi.fn(async () => {
      gatt.connected = true;
      return gatt;
    }),
    disconnect: vi.fn(() => {
      gatt.connected = false;
    }),
    getPrimaryService: vi.fn(async () => ({
      getCharacteristic: vi.fn(async () => ({
        writeValueWithoutResponse,
      })),
    })),
  };

  return {
    name: "RPP02N",
    gatt,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    writeValueWithoutResponse,
  };
}

const PrintButton = ({ sale = SAMPLE_SALE, shop = SAMPLE_SHOP }) => {
  const { printReceipt } = usePrintRouter();
  return (
    <button type="button" onClick={() => printReceipt(sale, shop)}>
      Print Receipt
    </button>
  );
};

describe("PrintConnectPromptModal integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.style.overflow = "";
  });

  it("prompts to connect when disconnected, prints via BLE on connect, and skips prompt once connected", async () => {
    const fakeDevice = createFakeDevice();
    const requestDevice = vi.fn().mockResolvedValue(fakeDevice);
    stubBluetooth(requestDevice);

    render(
      <BleProvider>
        <PrintButton />
      </BleProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Print Receipt" }));

    expect(
      screen.getByRole("dialog", { name: "Connect Receipt Printer" })
    ).toBeInTheDocument();
    expect(screen.getByText("Invoice #INV-0042")).toBeInTheDocument();
    expect(printInvoice).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Connect Printer & Print" })
    );

    await waitFor(() =>
      expect(fakeDevice.writeValueWithoutResponse).toHaveBeenCalled()
    );
    expect(requestDevice).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(printInvoice).not.toHaveBeenCalled();

    // Subsequent print while connected skips the prompt and writes directly.
    fakeDevice.writeValueWithoutResponse.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Print Receipt" }));
    await waitFor(() =>
      expect(fakeDevice.writeValueWithoutResponse).toHaveBeenCalled()
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps prompt open after chooser cancel and allows falling back to Print in Browser", async () => {
    const cancelErr = Object.assign(new Error("User cancelled"), {
      name: "NotFoundError",
    });
    const requestDevice = vi.fn().mockRejectedValue(cancelErr);
    stubBluetooth(requestDevice);

    render(
      <BleProvider>
        <PrintButton />
      </BleProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Print Receipt" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Connect Printer & Print" })
    );

    await waitFor(() => expect(requestDevice).toHaveBeenCalledTimes(1));
    expect(
      screen.getByRole("dialog", { name: "Connect Receipt Printer" })
    ).toBeInTheDocument();
    expect(printInvoice).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Print in Browser" }));
    expect(printInvoice).toHaveBeenCalledTimes(1);
    expect(printInvoice).toHaveBeenCalledWith(SAMPLE_SALE, SAMPLE_SHOP);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes without connecting or printing when Cancel is clicked", () => {
    const requestDevice = vi.fn();
    stubBluetooth(requestDevice);

    render(
      <BleProvider>
        <PrintButton />
      </BleProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Print Receipt" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(requestDevice).not.toHaveBeenCalled();
    expect(printInvoice).not.toHaveBeenCalled();
  });
});
