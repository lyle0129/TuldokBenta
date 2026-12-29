// pages/MyPayslips.jsx
import { useState } from "react";
import { Eye, FileSpreadsheet, Printer, Store } from "lucide-react";
import PayslipDocument from "../components/payroll/PayslipDocument";
import PayslipPrintModal from "../components/payroll/PayslipPrintModal";
import Modal from "../components/shared/Modal";
import Pagination from "../components/shared/Pagination";
import { pageSlice } from "../utils/sortRows";
import {
  alertClass,
  cancelButtonClass,
  rowActionAccents,
  rowActionClass,
  rowActionsClass,
  rowCardClass,
  submitButtonClass,
} from "../components/shared/fieldStyles";
import { PAYSLIP_STATUS_META, useMyPayslips } from "../hooks/usePayroll";
import { useShopProfile } from "../hooks/useShopProfile";
import { formatCurrency, formatRangeLabel } from "../utils/format";

const PAYSLIPS_PER_PAGE = 10;

const MyPayslips = () => {
  const { payslips, isLoading, isFetching, error } = useMyPayslips();
  const { shopProfile } = useShopProfile();
  const [selectedPayslip, setSelectedPayslip] = useState(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [page, setPage] = useState(1);
  const {
    rows: visiblePayslips,
    totalPages,
    page: safePage,
  } = pageSlice(payslips, page, PAYSLIPS_PER_PAGE);

  const selectedShop = selectedPayslip
    ? shopProfile && Number(shopProfile.id) === Number(selectedPayslip.shop_id)
      ? shopProfile
      : selectedPayslip.shop_name
        ? { name: selectedPayslip.shop_name }
        : null
    : null;

  return (
    <div className="max-w-5xl mx-auto px-2 sm:px-4 py-4 sm:py-6 space-y-5">
      <div className="print:hidden">
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
          <FileSpreadsheet
            size={26}
            className="text-blue-600 dark:text-blue-400"
            aria-hidden="true"
          />
          My Payslips
        </h1>
        <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
          View your finalized and paid payslips across all shops, including daily
          attendance breakdowns and adjustments.
        </p>
      </div>

      {error && (
        <div role="alert" className={alertClass}>
          {error}
        </div>
      )}

      <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4 sm:p-6 print:hidden">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-gray-800 dark:text-gray-100">
            Payslips ({payslips.length})
          </h2>
          {isFetching && !isLoading && (
            <span className="text-xs text-gray-500 dark:text-gray-400">
              Refreshing…
            </span>
          )}
        </div>

        {isLoading ? (
          <p className="py-10 text-center text-gray-500 dark:text-gray-400 animate-pulse">
            Loading your payslips…
          </p>
        ) : payslips.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-500 dark:text-gray-400 italic">
            No finalized or paid payslips available yet.
          </p>
        ) : (
          <div className="space-y-4">
            {visiblePayslips.map((p) => {
              const statusMeta = PAYSLIP_STATUS_META[p.status] ?? {
                label: p.status,
                badgeClass:
                  "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
              };
              const shopLabel = p.shop_name || `Shop #${p.shop_id}`;

              return (
                <div key={p.id} className={rowCardClass}>
                  <div className="flex-1 min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200">
                        <Store size={12} aria-hidden="true" />
                        {shopLabel}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      <span className="font-semibold text-gray-900 dark:text-gray-100">
                        {formatRangeLabel(p.period_start, p.period_end)}
                      </span>
                      <span className="font-mono text-xs text-gray-500 dark:text-gray-400">
                        ({p.period_start} to {p.period_end})
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-sm">
                      <div className="rounded-md bg-gray-50 dark:bg-gray-900/50 p-2">
                        <span className="text-[11px] text-gray-500 dark:text-gray-400 block">
                          Basic ({p.total_days}d)
                        </span>
                        <span className="font-semibold text-gray-900 dark:text-gray-100">
                          {formatCurrency(p.basic_pay)}
                        </span>
                      </div>
                      <div className="rounded-md bg-gray-50 dark:bg-gray-900/50 p-2">
                        <span className="text-[11px] text-gray-500 dark:text-gray-400 block">
                          OT ({p.total_ot_hours}h)
                        </span>
                        <span className="font-semibold text-gray-900 dark:text-gray-100">
                          {formatCurrency(p.ot_pay)}
                        </span>
                      </div>
                      <div className="rounded-md bg-gray-50 dark:bg-gray-900/50 p-2">
                        <span className="text-[11px] text-gray-500 dark:text-gray-400 block">
                          Commissions
                        </span>
                        <span className="font-semibold text-gray-900 dark:text-gray-100">
                          {formatCurrency(p.total_commission ?? p.fold_commission)}
                        </span>
                      </div>
                      <div className="rounded-md bg-gray-50 dark:bg-gray-900/50 p-2">
                        <span className="text-[11px] text-gray-500 dark:text-gray-400 block">
                          Gross
                        </span>
                        <span className="font-semibold text-gray-900 dark:text-gray-100">
                          {formatCurrency(p.gross_pay)}
                        </span>
                      </div>
                      <div className="rounded-md bg-gray-50 dark:bg-gray-900/50 p-2">
                        <span className="text-[11px] text-gray-500 dark:text-gray-400 block">
                          Additions
                        </span>
                        <span className="font-semibold text-green-700 dark:text-green-400">
                          +{formatCurrency(p.total_additions)}
                        </span>
                      </div>
                      <div className="rounded-md bg-gray-50 dark:bg-gray-900/50 p-2">
                        <span className="text-[11px] text-gray-500 dark:text-gray-400 block">
                          Deductions
                        </span>
                        <span className="font-semibold text-red-700 dark:text-red-400">
                          −{formatCurrency(p.total_deductions)}
                        </span>
                      </div>
                      <div className="rounded-md bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 p-2">
                        <span className="text-[11px] text-blue-700 dark:text-blue-300 block">
                          Net Pay
                        </span>
                        <span className="font-bold text-blue-900 dark:text-blue-100">
                          {formatCurrency(p.net_pay)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className={rowActionsClass}>
                    <button
                      type="button"
                      onClick={() => setSelectedPayslip(p)}
                      aria-label={`View breakdown for payslip #${p.id}`}
                      className={rowActionClass(rowActionAccents.purple)}
                    >
                      <Eye size={16} aria-hidden="true" />
                      View Breakdown
                    </button>
                  </div>
                </div>
              );
            })}
            <Pagination
              currentPage={safePage}
              totalPages={totalPages}
              onPageChange={setPage}
              totalItems={payslips.length}
              pageSize={PAYSLIPS_PER_PAGE}
            />
          </div>
        )}
      </div>

      {/* Printable Detail Breakdown Modal */}
      <Modal
        open={Boolean(selectedPayslip)}
        onClose={() => {
          setPrintOpen(false);
          setSelectedPayslip(null);
        }}
        title={
          selectedPayslip
            ? `Payslip #${selectedPayslip.id} · ${
                selectedPayslip.shop_name || `Shop #${selectedPayslip.shop_id}`
              }`
            : "Payslip Breakdown"
        }
        accent="purple"
        size="2xl"
        variant="sheet"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-3 print:hidden">
            <button
              type="button"
              onClick={() => setPrintOpen(true)}
              className={`${submitButtonClass("bg-purple-600 hover:bg-purple-700")} flex items-center justify-center gap-2`}
            >
              <Printer size={18} aria-hidden="true" />
              Print Payslip
            </button>
            <button
              type="button"
              onClick={() => {
                setPrintOpen(false);
                setSelectedPayslip(null);
              }}
              className={cancelButtonClass}
            >
              Close
            </button>
          </div>
        }
      >
        <PayslipDocument
          payslip={selectedPayslip}
          adjustments={selectedPayslip?.adjustments ?? []}
        />
      </Modal>

      <PayslipPrintModal
        open={printOpen && Boolean(selectedPayslip)}
        onClose={() => setPrintOpen(false)}
        payslip={selectedPayslip}
        adjustments={selectedPayslip?.adjustments ?? []}
        shop={selectedShop}
      />
    </div>
  );
};

export default MyPayslips;
