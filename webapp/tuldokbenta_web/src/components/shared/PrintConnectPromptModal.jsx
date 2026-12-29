// components/shared/PrintConnectPromptModal.jsx
import { Bluetooth, Printer } from "lucide-react";
import { useBle } from "../../context/BleContext";
import Modal from "./Modal";
import {
  alertClass,
  cancelButtonClass,
  submitButtonClass,
} from "./fieldStyles";

/**
 * Shown when a cashier presses Print / Reprint while no BLE printer is
 * connected on a Web Bluetooth–capable browser.
 *
 * Keeps both actions synchronous to the user's click gesture so Web Bluetooth's
 * device chooser and the browser print tab fallback are never blocked.
 */
const PrintConnectPromptModal = ({ pendingPrint, onClose }) => {
  const { bleState, errorMessage, connect } = useBle();
  const isConnecting = bleState === "connecting";
  const invoiceNumber = pendingPrint?.sale?.invoice_number;
  const documentLabel =
    pendingPrint?.documentLabel ||
    (invoiceNumber ? `Invoice #${invoiceNumber}` : null);
  const modalTitle = pendingPrint?.title || "Connect Receipt Printer";

  const handleConnectAndPrint = async () => {
    const connected = await connect();
    if (connected && pendingPrint) {
      const job = pendingPrint;
      onClose();
      await job.printViaBle();
    }
  };

  const handlePrintInBrowser = () => {
    if (!pendingPrint) return;
    const job = pendingPrint;
    // Call synchronously inside click handler to preserve popup activation.
    job.printViaBrowser();
    onClose();
  };

  return (
    <Modal
      open={Boolean(pendingPrint)}
      onClose={isConnecting ? () => {} : onClose}
      title={modalTitle}
      accent="purple"
      size="sm"
      footer={
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={isConnecting}
            onClick={handleConnectAndPrint}
            className={`${submitButtonClass(
              "bg-purple-600 hover:bg-purple-700"
            )} w-full flex items-center justify-center gap-2`}
          >
            <Bluetooth size={17} aria-hidden="true" />
            {isConnecting ? "Connecting…" : "Connect Printer & Print"}
          </button>
          <div className="flex flex-col-reverse sm:flex-row gap-2">
            <button
              type="button"
              disabled={isConnecting}
              onClick={onClose}
              className={`${cancelButtonClass} flex-1`}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isConnecting}
              onClick={handlePrintInBrowser}
              className="flex-1 min-h-11 px-4 py-2 rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <Printer size={16} aria-hidden="true" />
              Print in Browser
            </button>
          </div>
        </div>
      }
    >
      <p className="text-sm text-gray-600 dark:text-gray-300">
        {documentLabel ? (
          <>
            No Bluetooth printer is connected for{" "}
            <strong className="text-gray-900 dark:text-gray-100">
              {documentLabel}
            </strong>
            . Connect your printer to print now, or open the browser print tab
            instead.
          </>
        ) : (
          "No Bluetooth printer is connected. Connect your printer to print now, or open the browser print tab instead."
        )}
      </p>

      {bleState === "error" && errorMessage && (
        <div role="alert" className={`${alertClass} mt-4`}>
          {errorMessage}
        </div>
      )}
    </Modal>
  );
};

export default PrintConnectPromptModal;
