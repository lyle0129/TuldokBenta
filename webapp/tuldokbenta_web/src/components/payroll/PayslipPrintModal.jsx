// components/payroll/PayslipPrintModal.jsx
import { useState } from "react";
import { Bluetooth, FileText, Printer, Receipt } from "lucide-react";
import { useBle } from "../../context/BleContext";
import { usePrintRouter } from "../../hooks/usePrintRouter";
import { formatRangeLabel } from "../../utils/format";
import { printPayslipHalfLetter } from "../../utils/printPayslip";
import Modal from "../shared/Modal";
import { cancelButtonClass } from "../shared/fieldStyles";

/**
 * Print format chooser shown when pressing "Print Payslip" in Manager
 * PayslipsPanel or Worker MyPayslips. Keeps the in-app payslip view unchanged.
 */
const PayslipPrintModal = ({
  open,
  onClose,
  payslip,
  adjustments = [],
  shop = null,
}) => {
  const { bleState, isSupported } = useBle();
  const { printPayslipThermal } = usePrintRouter();
  const [includeDailyBreakdown, setIncludeDailyBreakdown] = useState(true);

  if (!payslip) return null;

  const workerName = payslip.full_name || payslip.username || "Worker";
  const periodLabel = formatRangeLabel(payslip.period_start, payslip.period_end);
  const paperWidth = Number(shop?.receipt_paper_width_mm) || 58;
  const hasDailyBreakdown =
    Array.isArray(payslip.daily_breakdown) && payslip.daily_breakdown.length > 0;

  const thermalHint =
    bleState === "connected"
      ? "Bluetooth printer connected — prints directly to roll."
      : isSupported
        ? "Connect a Bluetooth printer or open the browser thermal view."
        : "Opens a compact thermal receipt view ready to print.";

  const handleThermal = () => {
    const options = { includeDailyBreakdown };
    onClose();
    // Call synchronously inside click handler so popup/BLE user activation holds.
    printPayslipThermal(payslip, adjustments, shop, options);
  };

  const handleHalfLetter = () => {
    const options = { includeDailyBreakdown };
    onClose();
    printPayslipHalfLetter(payslip, adjustments, shop, options);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Print Payslip"
      accent="purple"
      size="sm"
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className={cancelButtonClass}
          >
            Cancel
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Choose a paper format for{" "}
          <strong className="text-gray-900 dark:text-gray-100">
            Payslip #{payslip.id} · {workerName}
          </strong>{" "}
          <span className="text-xs text-gray-500 dark:text-gray-400">
            ({periodLabel})
          </span>
        </p>

        {hasDailyBreakdown && (
          <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/50 cursor-pointer text-sm text-gray-800 dark:text-gray-200">
            <input
              type="checkbox"
              checked={includeDailyBreakdown}
              onChange={(e) => setIncludeDailyBreakdown(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500"
            />
            <span>Include daily attendance breakdown</span>
          </label>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            aria-label="Print on Thermal Paper"
            onClick={handleThermal}
            className="w-full text-left p-3.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 hover:border-purple-500 hover:bg-purple-50/60 dark:hover:border-purple-400 dark:hover:bg-purple-950/30 transition-colors flex items-start gap-3"
          >
            <div className="mt-0.5 p-2 rounded-md bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-200 shrink-0">
              {bleState === "connected" ? (
                <Bluetooth size={18} aria-hidden="true" />
              ) : (
                <Receipt size={18} aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-sm text-gray-900 dark:text-gray-100">
                Thermal Paper ({paperWidth}mm)
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                {thermalHint}
              </div>
            </div>
          </button>

          <button
            type="button"
            aria-label="Print on Half Letter Paper"
            onClick={handleHalfLetter}
            className="w-full text-left p-3.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 hover:border-blue-500 hover:bg-blue-50/60 dark:hover:border-blue-400 dark:hover:bg-blue-950/30 transition-colors flex items-start gap-3"
          >
            <div className="mt-0.5 p-2 rounded-md bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-200 shrink-0">
              {hasDailyBreakdown ? (
                <FileText size={18} aria-hidden="true" />
              ) : (
                <Printer size={18} aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-sm text-gray-900 dark:text-gray-100">
                Half Letter Paper (8.5&quot; &times; 5.5&quot;)
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Formatted landscape payslip for standard printers (cuts cleanly
                in half on Letter bond).
              </div>
            </div>
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default PayslipPrintModal;
