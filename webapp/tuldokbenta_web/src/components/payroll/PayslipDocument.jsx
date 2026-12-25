// components/payroll/PayslipDocument.jsx
import { ADJUSTMENT_TYPE_META, PAYSLIP_STATUS_META } from "../../hooks/usePayroll";
import { formatCurrency, formatDateTime, formatRangeLabel } from "../../utils/format";

/**
 * Shared printable payslip breakdown view used by both Manager PayslipsPanel
 * and Worker MyPayslips.
 */
const PayslipDocument = ({ payslip, adjustments = [] }) => {
  if (!payslip) return null;

  const workerName = payslip.full_name || payslip.username || "Worker";
  const statusMeta = PAYSLIP_STATUS_META[payslip.status] ?? {
    label: payslip.status,
    badgeClass: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
  };
  const breakdown = Array.isArray(payslip.daily_breakdown)
    ? payslip.daily_breakdown
    : [];
  const attachedAdjustments = Array.isArray(adjustments)
    ? adjustments
    : Array.isArray(payslip.adjustments)
      ? payslip.adjustments
      : [];

  return (
    <div className="space-y-5 text-gray-800 dark:text-gray-100 print:text-black print:bg-white">
      {/* Payslip Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-gray-200 dark:border-gray-700 print:border-gray-300 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-bold text-gray-900 dark:text-gray-100 print:text-black">
              {workerName}
            </h3>
            {payslip.username && payslip.full_name && (
              <span className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600">
                @{payslip.username}
              </span>
            )}
            <span
              className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>
            {payslip.linked_expense_id && (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200 print:border print:border-gray-300">
                Posted to Expenses
              </span>
            )}
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-300 print:text-gray-700 mt-1">
            Period:{" "}
            <span className="font-medium">
              {formatRangeLabel(payslip.period_start, payslip.period_end)}
            </span>{" "}
            <span className="font-mono text-xs text-gray-500 dark:text-gray-400 print:text-gray-600">
              ({payslip.period_start} to {payslip.period_end})
            </span>
          </p>
          {payslip.shop_name && (
            <p className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600 mt-0.5">
              Shop: {payslip.shop_name}
            </p>
          )}
        </div>

        <div className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600 sm:text-right space-y-0.5">
          <div>Payslip #{payslip.id}</div>
          {payslip.paid_at && <div>Paid: {formatDateTime(payslip.paid_at)}</div>}
        </div>
      </div>

      {/* Rate Snapshots */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-gray-50 dark:bg-gray-800/70 print:bg-gray-50 border border-gray-200 dark:border-gray-700 print:border-gray-300 p-3 text-sm">
        <div>
          <span className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600 block">
            Daily Rate Snapshot
          </span>
          <span className="font-semibold text-gray-900 dark:text-gray-100 print:text-black">
            {formatCurrency(payslip.daily_rate_snapshot)} / day
          </span>
        </div>
        <div>
          <span className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600 block">
            OT Hourly Rate Snapshot
          </span>
          <span className="font-semibold text-gray-900 dark:text-gray-100 print:text-black">
            {formatCurrency(payslip.ot_hourly_rate_snapshot)} / hr
          </span>
        </div>
        {Array.isArray(payslip.commission_rates_snapshot) &&
        payslip.commission_rates_snapshot.length > 0 ? (
          payslip.commission_rates_snapshot.map((cr) => (
            <div key={cr.code}>
              <span className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600 block">
                {cr.name} Rate Snapshot
              </span>
              <span className="font-semibold text-gray-900 dark:text-gray-100 print:text-black">
                {cr.is_enabled === false
                  ? "Disabled"
                  : cr.calc_mode === "fixed_amount"
                    ? "Per-item ₱ (Inventory)"
                    : `${formatCurrency(cr.rate)} / ${cr.unit_label}`}
              </span>
            </div>
          ))
        ) : (
          <div>
            <span className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600 block">
              Fold Rate Snapshot
            </span>
            <span className="font-semibold text-gray-900 dark:text-gray-100 print:text-black">
              {formatCurrency(payslip.fold_rate_snapshot)} / fold
            </span>
          </div>
        )}
      </div>

      {/* Itemized Commissions Breakdown */}
      {Array.isArray(payslip.commission_summary) &&
        payslip.commission_summary.length > 0 && (
          <div className="rounded-lg border border-indigo-200 dark:border-indigo-800/70 print:border-gray-300 bg-indigo-50/40 dark:bg-indigo-950/30 print:bg-gray-50 p-3 text-sm space-y-1.5">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-indigo-800 dark:text-indigo-200 print:text-black">
              Commissions Breakdown
            </h4>
            <ul className="space-y-1">
              {payslip.commission_summary.map((c) => (
                <li
                  key={c.code}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm"
                >
                  <span className="text-gray-800 dark:text-gray-200 print:text-black">
                    <strong>{c.name}</strong>{" "}
                    {c.calc_mode === "fixed_amount"
                      ? "(per-item share)"
                      : `(${c.total_units} ${c.unit_label} × ${formatCurrency(c.rate)})`}
                    {c.split_mode === "manual" && (
                      <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 print:border print:border-gray-300">
                        manual
                      </span>
                    )}
                  </span>
                  <span className="font-semibold text-gray-900 dark:text-gray-100 print:text-black">
                    {formatCurrency(c.total_amount)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

      {/* Summary Totals */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 print:border-gray-300 p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600">
            Basic ({payslip.total_days}d)
          </div>
          <div className="font-semibold text-base text-gray-900 dark:text-gray-100 print:text-black">
            {formatCurrency(payslip.basic_pay)}
          </div>
        </div>
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 print:border-gray-300 p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600">
            OT ({payslip.total_ot_hours}h)
          </div>
          <div className="font-semibold text-base text-gray-900 dark:text-gray-100 print:text-black">
            {formatCurrency(payslip.ot_pay)}
          </div>
        </div>
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 print:border-gray-300 p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600">
            Commissions
            {Array.isArray(payslip.commission_summary) &&
            payslip.commission_summary.length === 1 &&
            payslip.commission_summary[0].code === "fold"
              ? ` (${payslip.total_folds})`
              : ""}
          </div>
          <div className="font-semibold text-base text-gray-900 dark:text-gray-100 print:text-black">
            {formatCurrency(
              payslip.total_commission ?? payslip.fold_commission
            )}
          </div>
        </div>
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 print:border-gray-300 p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600">
            Gross Pay
          </div>
          <div className="font-semibold text-base text-gray-900 dark:text-gray-100 print:text-black">
            {formatCurrency(payslip.gross_pay)}
          </div>
        </div>
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 print:border-gray-300 p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600">
            Additions (Bonus)
          </div>
          <div className="font-semibold text-base text-green-700 dark:text-green-400 print:text-black">
            +{formatCurrency(payslip.total_additions)}
          </div>
        </div>
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 print:border-gray-300 p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-600">
            Deductions (CA / Shortage)
          </div>
          <div className="font-semibold text-base text-red-700 dark:text-red-400 print:text-black">
            −{formatCurrency(payslip.total_deductions)}
          </div>
        </div>
        <div className="col-span-2 rounded-lg border-2 border-blue-500 dark:border-blue-400 print:border-black bg-blue-50/70 dark:bg-blue-950/40 print:bg-white p-3">
          <div className="text-xs font-medium text-blue-700 dark:text-blue-300 print:text-gray-700">
            Net Pay
          </div>
          <div className="font-bold text-xl text-blue-900 dark:text-blue-100 print:text-black">
            {formatCurrency(payslip.net_pay)}
          </div>
        </div>
      </div>

      {/* Daily Breakdown Table */}
      <div>
        <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100 print:text-black mb-2">
          Daily Breakdown ({breakdown.length} day{breakdown.length === 1 ? "" : "s"})
        </h4>
        {breakdown.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 italic">
            No attendance entries recorded in this period.
          </p>
        ) : (
          <div className="overflow-x-auto border border-gray-200 dark:border-gray-700 print:border-gray-300 rounded-lg">
            <table className="min-w-full text-xs sm:text-sm divide-y divide-gray-200 dark:divide-gray-700 print:divide-gray-300">
              <thead className="bg-gray-100 dark:bg-gray-800 print:bg-gray-100 text-gray-700 dark:text-gray-200 print:text-black">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Date</th>
                  <th className="px-3 py-2 text-right font-medium">Days</th>
                  <th className="px-3 py-2 text-right font-medium">OT hrs</th>
                  <th className="px-3 py-2 text-right font-medium">
                    Commissions
                  </th>
                  <th className="px-3 py-2 text-right font-medium">Basic</th>
                  <th className="px-3 py-2 text-right font-medium">OT</th>
                  <th className="px-3 py-2 text-right font-medium">Comm. Total</th>
                  <th className="px-3 py-2 text-right font-medium">Day Total</th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-gray-900/60 print:bg-white text-gray-800 dark:text-gray-100 print:text-black divide-y divide-gray-200 dark:divide-gray-700 print:divide-gray-300">
                {breakdown.map((row) => (
                  <tr
                    key={`${row.work_date}-${row.attendance_id ?? ""}`}
                    className="hover:bg-gray-50 dark:hover:bg-gray-800/70 print:hover:bg-transparent transition-colors"
                  >
                    <td className="px-3 py-2 font-mono text-gray-900 dark:text-gray-100 print:text-black whitespace-nowrap">
                      {row.work_date}
                    </td>
                    <td className="px-3 py-2 text-right">{row.day_fraction}</td>
                    <td className="px-3 py-2 text-right">{row.ot_hours}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {Array.isArray(row.commissions) &&
                      row.commissions.length > 0 ? (
                        <div className="space-y-0.5 text-xs">
                          {row.commissions.map((c) => (
                            <div key={c.code}>
                              <span className="font-medium text-gray-900 dark:text-gray-100 print:text-black">
                                {c.name}:
                              </span>{" "}
                              {c.split_mode === "manual" ? (
                                <span>
                                  {c.calc_mode === "fixed_amount"
                                    ? `${formatCurrency(c.effective_units)} (manual)`
                                    : `${c.effective_units} (manual)`}
                                </span>
                              ) : c.calc_mode === "fixed_amount" ? (
                                <span>
                                  {formatCurrency(c.shop_day_units)} /{" "}
                                  {c.eligible_count} →{" "}
                                  <span className="font-semibold text-gray-900 dark:text-white print:text-black">
                                    {formatCurrency(c.effective_units)}
                                  </span>
                                </span>
                              ) : (
                                <span>
                                  {c.shop_day_units} / {c.eligible_count} →{" "}
                                  <span className="font-semibold text-gray-900 dark:text-white print:text-black">
                                    {c.effective_units}
                                  </span>
                                </span>
                              )}
                              {c.override !== null &&
                                c.override !== undefined &&
                                c.split_mode !== "manual" && (
                                  <span className="ml-1 text-[10px] text-amber-700 dark:text-amber-300 print:text-gray-700">
                                    (ovr)
                                  </span>
                                )}{" "}
                              <span className="text-gray-500 dark:text-gray-400 print:text-gray-700">
                                · {formatCurrency(c.amount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <>
                          {row.shop_day_folds} / {row.on_duty_count} →{" "}
                          <span className="font-semibold text-gray-900 dark:text-white print:text-black">
                            {row.effective_fold_share}
                          </span>
                          {row.fold_share_override !== null &&
                            row.fold_share_override !== undefined && (
                              <span className="ml-1 text-[10px] text-amber-700 dark:text-amber-300 print:text-gray-700">
                                (ovr)
                              </span>
                            )}
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {formatCurrency(row.basic_pay)}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {formatCurrency(row.ot_pay)}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {formatCurrency(
                        row.day_commission_total ?? row.fold_commission
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-gray-900 dark:text-white print:text-black whitespace-nowrap">
                      {formatCurrency(row.day_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Attached Adjustments */}
      <div>
        <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100 print:text-black mb-2">
          Attached Adjustments &amp; Cash Advances ({attachedAdjustments.length})
        </h4>
        {attachedAdjustments.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 italic">
            No adjustments attached to this payslip.
          </p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700 print:divide-gray-300 border border-gray-200 dark:border-gray-700 print:border-gray-300 rounded-lg">
            {attachedAdjustments.map((adj) => {
              const meta = ADJUSTMENT_TYPE_META[adj.type] ?? {
                label: adj.type,
                isAddition: false,
                badgeClass:
                  "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
              };
              return (
                <li
                  key={adj.id}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-gray-600 dark:text-gray-300 print:text-gray-700">
                      {adj.adjustment_date}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                    {adj.linked_expense_id && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
                        Posted to Expenses
                      </span>
                    )}
                    {adj.notes && (
                      <span className="text-xs text-gray-500 dark:text-gray-400 print:text-gray-700">
                        {adj.notes}
                      </span>
                    )}
                  </div>
                  <span
                    className={`font-semibold ${
                      meta.isAddition
                        ? "text-green-700 dark:text-green-400 print:text-black"
                        : "text-red-700 dark:text-red-400 print:text-black"
                    }`}
                  >
                    {meta.isAddition ? "+" : "−"}
                    {formatCurrency(adj.amount)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {payslip.notes && (
        <div className="rounded-lg border border-gray-200 dark:border-gray-700 print:border-gray-300 p-3 text-sm">
          <span className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 print:text-gray-700 block mb-1">
            Notes
          </span>
          <p className="text-gray-700 dark:text-gray-200 print:text-black whitespace-pre-wrap">
            {payslip.notes}
          </p>
        </div>
      )}
    </div>
  );
};

export default PayslipDocument;
