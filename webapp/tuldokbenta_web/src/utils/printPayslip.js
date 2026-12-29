// utils/printPayslip.js
import { ADJUSTMENT_TYPE_META, PAYSLIP_STATUS_META } from "../hooks/usePayroll";
import { formatCurrency, formatDateTime, formatRangeLabel } from "./format";
import { buildReceiptHeader } from "./printInvoice";

const DEFAULT_PAPER_WIDTH_MM = 58;

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const resolvePayslipShop = (payslip, shop) => {
  if (shop) return shop;
  if (payslip?.shop_name) return { name: payslip.shop_name };
  return null;
};

const normalizeAdjustments = (payslip, adjustments) => {
  if (Array.isArray(adjustments) && adjustments.length > 0) return adjustments;
  if (Array.isArray(payslip?.adjustments)) return payslip.adjustments;
  return Array.isArray(adjustments) ? adjustments : [];
};

const commissionItemsFor = (payslip) => {
  if (
    Array.isArray(payslip?.commission_summary) &&
    payslip.commission_summary.length > 0
  ) {
    return payslip.commission_summary;
  }
  const foldComm = Number(payslip?.fold_commission ?? 0);
  const totalFolds = Number(payslip?.total_folds ?? 0);
  if (foldComm > 0 || totalFolds > 0) {
    return [
      {
        code: "fold",
        name: "Fold",
        unit_label: "fold",
        calc_mode: "per_unit_rate",
        total_units: totalFolds,
        rate: Number(payslip?.fold_rate_snapshot ?? 0),
        total_amount: foldComm,
        split_mode: "auto",
      },
    ];
  }
  return [];
};

const rateSnapshotsFor = (payslip) => {
  const items = [
    {
      label: "Daily Rate",
      value: `${formatCurrency(payslip?.daily_rate_snapshot)} / day`,
    },
    {
      label: "OT Rate",
      value: `${formatCurrency(payslip?.ot_hourly_rate_snapshot)} / hr`,
    },
  ];

  if (
    Array.isArray(payslip?.commission_rates_snapshot) &&
    payslip.commission_rates_snapshot.length > 0
  ) {
    for (const cr of payslip.commission_rates_snapshot) {
      items.push({
        label: `${cr.name} Rate`,
        value:
          cr.is_enabled === false
            ? "Disabled"
            : cr.calc_mode === "fixed_amount"
              ? "Per-item ₱ (Inventory)"
              : `${formatCurrency(cr.rate)} / ${cr.unit_label}`,
      });
    }
  } else {
    items.push({
      label: "Fold Rate",
      value: `${formatCurrency(payslip?.fold_rate_snapshot)} / fold`,
    });
  }

  return items;
};

const statusLabelFor = (payslip) =>
  PAYSLIP_STATUS_META[payslip?.status]?.label ?? String(payslip?.status ?? "");

const adjustmentMetaFor = (adj) =>
  ADJUSTMENT_TYPE_META[adj?.type] ?? {
    label: adj?.type ?? "Adjustment",
    isAddition: false,
  };

const workerDisplayName = (payslip) =>
  payslip?.full_name || payslip?.username || "Worker";

const formatCommissionDetail = (c) => {
  if (c.calc_mode === "fixed_amount") return "(per-item share)";
  const manual = c.split_mode === "manual" ? " [manual]" : "";
  return `(${c.total_units} ${c.unit_label} × ${formatCurrency(c.rate)})${manual}`;
};

const formatRowCommissionsHtml = (row) => {
  if (Array.isArray(row.commissions) && row.commissions.length > 0) {
    return row.commissions
      .map((c) => {
        const share =
          c.split_mode === "manual"
            ? c.calc_mode === "fixed_amount"
              ? `${formatCurrency(c.effective_units)} (manual)`
              : `${c.effective_units} (manual)`
            : c.calc_mode === "fixed_amount"
              ? `${formatCurrency(c.shop_day_units)}/${c.eligible_count} → ${formatCurrency(c.effective_units)}`
              : `${c.shop_day_units}/${c.eligible_count} → ${c.effective_units}`;
        const ovr =
          c.override !== null &&
          c.override !== undefined &&
          c.split_mode !== "manual"
            ? " (ovr)"
            : "";
        return `<div><strong>${escapeHtml(c.name)}:</strong> ${escapeHtml(share)}${ovr} · ${escapeHtml(formatCurrency(c.amount))}</div>`;
      })
      .join("");
  }

  const ovr =
    row.fold_share_override !== null && row.fold_share_override !== undefined
      ? " (ovr)"
      : "";
  return `${escapeHtml(row.shop_day_folds ?? 0)}/${escapeHtml(row.on_duty_count ?? 0)} → ${escapeHtml(row.effective_fold_share ?? 0)}${ovr}`;
};

/**
 * Pure HTML builder for thermal-paper payslips (58 mm or 80 mm roll).
 */
export function buildPayslipThermalDocument(
  payslip,
  adjustments = [],
  shop = null,
  { printButton = true, includeDailyBreakdown = true } = {}
) {
  if (!payslip) return "";

  const resolvedShop = resolvePayslipShop(payslip, shop);
  const paperWidth =
    Number(resolvedShop?.receipt_paper_width_mm) || DEFAULT_PAPER_WIDTH_MM;
  const workerName = workerDisplayName(payslip);
  const statusLabel = statusLabelFor(payslip);
  const periodLabel = formatRangeLabel(payslip.period_start, payslip.period_end);
  const rates = rateSnapshotsFor(payslip);
  const commissions = commissionItemsFor(payslip);
  const attachedAdjustments = normalizeAdjustments(payslip, adjustments);
  const breakdown = Array.isArray(payslip.daily_breakdown)
    ? payslip.daily_breakdown
    : [];

  const ratesHtml = rates
    .map(
      (r) =>
        `<div class="row"><span>${escapeHtml(r.label)}</span><span>${escapeHtml(r.value)}</span></div>`
    )
    .join("");

  const commissionsHtml = commissions
    .map(
      (c) =>
        `<div class="sub-item">
          <div class="row"><span>${escapeHtml(c.name)}</span><span>${escapeHtml(formatCurrency(c.total_amount))}</span></div>
          <div class="muted">${escapeHtml(formatCommissionDetail(c))}</div>
        </div>`
    )
    .join("");

  const adjustmentsHtml =
    attachedAdjustments.length > 0
      ? `
        <hr />
        <div class="section-title">ADJUSTMENTS &amp; CA</div>
        ${attachedAdjustments
          .map((adj) => {
            const meta = adjustmentMetaFor(adj);
            const sign = meta.isAddition ? "+" : "−";
            return `<div class="sub-item">
              <div class="row">
                <span>${escapeHtml(adj.adjustment_date)} ${escapeHtml(meta.label)}</span>
                <span>${sign}${escapeHtml(formatCurrency(adj.amount))}</span>
              </div>
              ${adj.notes ? `<div class="muted">${escapeHtml(adj.notes)}</div>` : ""}
            </div>`;
          })
          .join("")}
      `
      : "";

  const breakdownHtml =
    includeDailyBreakdown && breakdown.length > 0
      ? `
        <hr />
        <div class="section-title">DAILY BREAKDOWN (${breakdown.length}d)</div>
        ${breakdown
          .map((row) => {
            const commTotal = row.day_commission_total ?? row.fold_commission;
            const commParts = [];
            if (Number(row.basic_pay) > 0) {
              commParts.push(`B:${formatCurrency(row.basic_pay)}`);
            }
            if (Number(row.ot_pay) > 0) {
              commParts.push(`OT:${formatCurrency(row.ot_pay)}`);
            }
            if (Number(commTotal) > 0) {
              commParts.push(`C:${formatCurrency(commTotal)}`);
            }
            return `<div class="sub-item">
              <div class="row">
                <span>${escapeHtml(row.work_date)} (${escapeHtml(row.day_fraction)}d/${escapeHtml(row.ot_hours)}h)</span>
                <span>${escapeHtml(formatCurrency(row.day_total))}</span>
              </div>
              ${
                commParts.length > 0
                  ? `<div class="muted">${escapeHtml(commParts.join("  "))}</div>`
                  : ""
              }
            </div>`;
          })
          .join("")}
      `
      : "";

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Payslip #${escapeHtml(payslip.id)} - ${escapeHtml(workerName)}</title>
    <style>
      @page {
        size: ${paperWidth}mm auto;
        margin: 0;
      }
      * { box-sizing: border-box; }
      body {
        font-family: monospace;
        font-size: 11.5px;
        line-height: 1.3;
        width: ${paperWidth}mm;
        margin: 0;
        padding: 3px;
        color: #000;
        background: #fff;
      }
      p { margin: 2px 0; }
      hr {
        border: 0;
        border-top: 1px dashed #000;
        margin: 5px 0;
      }
      .center { text-align: center; }
      .bold { font-weight: bold; }
      .title { font-size: 13px; font-weight: bold; letter-spacing: 0.5px; margin: 2px 0; }
      .section-title { font-size: 10.5px; font-weight: bold; margin: 3px 0; }
      .row {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 6px;
      }
      .row span:last-child { white-space: nowrap; text-align: right; }
      .sub-item { margin-bottom: 3px; }
      .muted { font-size: 10px; color: #222; }
      .net-pay { font-size: 14px; font-weight: bold; padding: 2px 0; }
      .sig { margin-top: 16px; padding-top: 2px; }
      .sig-line { border-top: 1px solid #000; margin-top: 20px; padding-top: 2px; text-align: center; font-size: 10px; }
      .print-btn {
        display: block;
        margin: 14px auto 8px;
        padding: 8px 14px;
        font-size: 13px;
        font-family: system-ui, -apple-system, sans-serif;
        background: #2563eb;
        color: #fff;
        border: none;
        border-radius: 6px;
        cursor: pointer;
      }
      @media print {
        .no-print { display: none !important; }
      }
    </style>
  </head>
  <body>
    ${resolvedShop ? buildReceiptHeader(resolvedShop) : ""}
    <div class="center title">PAYSLIP</div>
    <hr />
    <div class="row"><span>Payslip #${escapeHtml(payslip.id)}</span><span class="bold">${escapeHtml(statusLabel)}</span></div>
    <p>Worker: <span class="bold">${escapeHtml(workerName)}</span>${
      payslip.username && payslip.full_name
        ? ` (@${escapeHtml(payslip.username)})`
        : ""
    }</p>
    <p>Period: ${escapeHtml(periodLabel)}</p>
    <p class="muted">${escapeHtml(payslip.period_start)} to ${escapeHtml(payslip.period_end)}</p>
    ${
      payslip.paid_at
        ? `<p>Paid: ${escapeHtml(formatDateTime(payslip.paid_at))}</p>`
        : ""
    }

    <hr />
    <div class="section-title">RATES</div>
    ${ratesHtml}

    <hr />
    <div class="section-title">EARNINGS</div>
    <div class="row"><span>Basic (${escapeHtml(payslip.total_days)}d)</span><span>${escapeHtml(formatCurrency(payslip.basic_pay))}</span></div>
    <div class="row"><span>OT (${escapeHtml(payslip.total_ot_hours)}h)</span><span>${escapeHtml(formatCurrency(payslip.ot_pay))}</span></div>
    ${
      commissions.length > 0
        ? commissionsHtml
        : `<div class="row"><span>Commissions</span><span>${escapeHtml(formatCurrency(payslip.total_commission ?? payslip.fold_commission))}</span></div>`
    }
    <div class="row bold" style="margin-top:3px;"><span>Gross Pay</span><span>${escapeHtml(formatCurrency(payslip.gross_pay))}</span></div>

    ${adjustmentsHtml}

    <hr />
    <div class="row"><span>Additions (Bonus)</span><span>+${escapeHtml(formatCurrency(payslip.total_additions))}</span></div>
    <div class="row"><span>Deductions</span><span>−${escapeHtml(formatCurrency(payslip.total_deductions))}</span></div>

    <hr />
    <div class="row net-pay"><span>NET PAY</span><span>${escapeHtml(formatCurrency(payslip.net_pay))}</span></div>
    <hr />

    ${breakdownHtml}

    ${
      payslip.notes
        ? `<hr /><div class="section-title">NOTES</div><p class="muted">${escapeHtml(payslip.notes)}</p>`
        : ""
    }

    <div class="sig">
      <div class="sig-line">Received by: ${escapeHtml(workerName)}</div>
    </div>

    ${
      printButton
        ? `<button type="button" class="print-btn no-print" onclick="window.print()">Print Thermal Payslip</button>`
        : ""
    }
  </body>
</html>`;
}

/**
 * Pure HTML builder for Half Letter Landscape (8.5in × 5.5in) payslips.
 * High-contrast black-on-white print layout suitable for standard printers
 * and clean half-cutting on Letter bond paper.
 */
export function buildPayslipHalfLetterDocument(
  payslip,
  adjustments = [],
  shop = null,
  { printButton = true, includeDailyBreakdown = true } = {}
) {
  if (!payslip) return "";

  const resolvedShop = resolvePayslipShop(payslip, shop);
  const logoSrc = resolvedShop?.logo_data_url || resolvedShop?.logo_url || "";
  const workerName = workerDisplayName(payslip);
  const statusLabel = statusLabelFor(payslip);
  const periodLabel = formatRangeLabel(payslip.period_start, payslip.period_end);
  const rates = rateSnapshotsFor(payslip);
  const commissions = commissionItemsFor(payslip);
  const attachedAdjustments = normalizeAdjustments(payslip, adjustments);
  const breakdown = Array.isArray(payslip.daily_breakdown)
    ? payslip.daily_breakdown
    : [];

  const ratesHtml = rates
    .map(
      (r) =>
        `<div class="rate-cell">
          <div class="rate-label">${escapeHtml(r.label)}</div>
          <div class="rate-value">${escapeHtml(r.value)}</div>
        </div>`
    )
    .join("");

  const commissionsHtml =
    commissions.length > 0
      ? commissions
          .map(
            (c) =>
              `<div class="line-row">
                <span><strong>${escapeHtml(c.name)}</strong> <span class="muted">${escapeHtml(formatCommissionDetail(c))}</span></span>
                <span class="num">${escapeHtml(formatCurrency(c.total_amount))}</span>
              </div>`
          )
          .join("")
      : `<div class="line-row">
          <span>Commissions</span>
          <span class="num">${escapeHtml(formatCurrency(payslip.total_commission ?? payslip.fold_commission))}</span>
        </div>`;

  const adjustmentsListHtml =
    attachedAdjustments.length > 0
      ? `<ul class="adj-list">
          ${attachedAdjustments
            .map((adj) => {
              const meta = adjustmentMetaFor(adj);
              const sign = meta.isAddition ? "+" : "−";
              return `<li>
                <span class="adj-left">
                  <span class="mono">${escapeHtml(adj.adjustment_date)}</span>
                  <strong>${escapeHtml(meta.label)}</strong>
                  ${adj.notes ? `<span class="muted">· ${escapeHtml(adj.notes)}</span>` : ""}
                </span>
                <span class="num">${sign}${escapeHtml(formatCurrency(adj.amount))}</span>
              </li>`;
            })
            .join("")}
        </ul>`
      : `<p class="muted italic" style="margin:4px 0 0;">No adjustments attached.</p>`;

  const breakdownRowsHtml = breakdown
    .map(
      (row) => `
      <tr>
        <td class="mono nowrap">${escapeHtml(row.work_date)}</td>
        <td class="num">${escapeHtml(row.day_fraction)}</td>
        <td class="num">${escapeHtml(row.ot_hours)}</td>
        <td class="comm-cell">${formatRowCommissionsHtml(row)}</td>
        <td class="num nowrap">${escapeHtml(formatCurrency(row.basic_pay))}</td>
        <td class="num nowrap">${escapeHtml(formatCurrency(row.ot_pay))}</td>
        <td class="num nowrap">${escapeHtml(formatCurrency(row.day_commission_total ?? row.fold_commission))}</td>
        <td class="num nowrap bold">${escapeHtml(formatCurrency(row.day_total))}</td>
      </tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Payslip #${escapeHtml(payslip.id)} - ${escapeHtml(workerName)} (Half Letter)</title>
    <style>
      @page {
        size: 8.5in 5.5in;
        margin: 7mm;
      }
      * { box-sizing: border-box; }
      body {
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
        font-size: 11px;
        line-height: 1.3;
        color: #111827;
        background: #f3f4f6;
        margin: 0;
        padding: 16px;
      }
      .toolbar {
        max-width: 8.5in;
        margin: 0 auto 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        background: #fff;
        border: 1px solid #d1d5db;
        border-radius: 8px;
        padding: 8px 12px;
      }
      .toolbar-label { font-size: 12px; font-weight: 600; color: #374151; }
      .toolbar-actions { display: flex; gap: 8px; }
      .btn {
        padding: 6px 14px;
        font-size: 12px;
        font-weight: 600;
        border-radius: 6px;
        cursor: pointer;
        border: 1px solid transparent;
      }
      .btn-primary { background: #1d4ed8; color: #fff; }
      .btn-secondary { background: #fff; color: #374151; border-color: #d1d5db; }
      .sheet {
        max-width: 8.5in;
        margin: 0 auto;
        background: #fff;
        border: 1px solid #d1d5db;
        border-radius: 4px;
        padding: 14px 16px;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
      }
      .header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
        border-bottom: 1.5px solid #111827;
        padding-bottom: 8px;
        margin-bottom: 8px;
      }
      .shop-block { display: flex; align-items: flex-start; gap: 10px; }
      .shop-logo { max-height: 34px; width: auto; object-fit: contain; }
      .shop-name { font-size: 14px; font-weight: 700; margin: 0; }
      .shop-meta { font-size: 10px; color: #4b5563; margin: 1px 0 0; }
      .doc-meta { text-align: right; }
      .doc-title { font-size: 15px; font-weight: 800; letter-spacing: 0.08em; margin: 0; }
      .doc-sub { font-size: 10px; color: #374151; margin: 2px 0 0; }
      .badge {
        display: inline-block;
        padding: 1px 6px;
        border: 1px solid #111827;
        border-radius: 3px;
        font-size: 9.5px;
        font-weight: 700;
        text-transform: uppercase;
        margin-left: 4px;
      }
      .employee-bar {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: 8px;
        font-size: 11px;
        margin-bottom: 8px;
      }
      .rates-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
        gap: 6px;
        border: 1px solid #d1d5db;
        background: #f9fafb;
        padding: 6px 8px;
        border-radius: 3px;
        margin-bottom: 8px;
      }
      .rate-label { font-size: 9.5px; color: #4b5563; text-transform: uppercase; }
      .rate-value { font-size: 11px; font-weight: 700; }
      .summary-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
        margin-bottom: 8px;
      }
      .panel {
        border: 1px solid #d1d5db;
        border-radius: 3px;
        padding: 7px 9px;
      }
      .panel-title {
        font-size: 9.5px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: #374151;
        border-bottom: 1px solid #e5e7eb;
        padding-bottom: 3px;
        margin: 0 0 5px;
      }
      .line-row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 8px;
        margin: 2.5px 0;
        font-size: 10.5px;
      }
      .total-row {
        border-top: 1px solid #111827;
        margin-top: 5px;
        padding-top: 4px;
        font-weight: 700;
      }
      .net-box {
        margin-top: 6px;
        border: 1.5px solid #111827;
        background: #f3f4f6;
        padding: 5px 8px;
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .net-label { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
      .net-value { font-size: 15px; font-weight: 800; }
      .adj-list { list-style: none; margin: 4px 0 0; padding: 0; border-top: 1px dashed #d1d5db; }
      .adj-list li {
        display: flex;
        justify-content: space-between;
        gap: 6px;
        padding: 2.5px 0;
        border-bottom: 1px dotted #e5e7eb;
        font-size: 9.5px;
      }
      .adj-left { min-width: 0; }
      .section-heading {
        font-size: 10px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        margin: 8px 0 4px;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 9.5px;
      }
      th, td {
        border: 1px solid #d1d5db;
        padding: 3px 5px;
        vertical-align: top;
      }
      th {
        background: #f3f4f6;
        font-weight: 700;
        text-align: right;
      }
      th:first-child, th.comm-head { text-align: left; }
      .comm-cell { text-align: left; font-size: 9px; }
      .notes-box {
        margin-top: 6px;
        border: 1px solid #d1d5db;
        border-radius: 3px;
        padding: 5px 8px;
        font-size: 9.5px;
      }
      .signatures {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 28px;
        margin-top: 18px;
        font-size: 10px;
      }
      .sig-box {
        border-top: 1px solid #111827;
        padding-top: 3px;
        text-align: center;
        color: #374151;
      }
      .mono { font-family: monospace; }
      .num { text-align: right; font-variant-numeric: tabular-nums; }
      .nowrap { white-space: nowrap; }
      .bold { font-weight: 700; }
      .muted { color: #4b5563; }
      .italic { font-style: italic; }
      @media print {
        body {
          background: #fff !important;
          padding: 0 !important;
        }
        .no-print {
          display: none !important;
        }
        .sheet {
          box-shadow: none !important;
          border: none !important;
          border-radius: 0 !important;
          max-width: none !important;
          padding: 0 !important;
        }
      }
    </style>
  </head>
  <body>
    ${
      printButton
        ? `<div class="toolbar no-print">
            <span class="toolbar-label">Half Letter Payslip (8.5&quot; &times; 5.5&quot;)</span>
            <div class="toolbar-actions">
              <button type="button" class="btn btn-secondary" onclick="window.close()">Close</button>
              <button type="button" class="btn btn-primary" onclick="window.print()">Print Payslip</button>
            </div>
          </div>`
        : ""
    }

    <div class="sheet">
      <div class="header">
        <div class="shop-block">
          ${logoSrc ? `<img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(resolvedShop?.name ?? "Shop logo")}" class="shop-logo" />` : ""}
          <div>
            <p class="shop-name">${escapeHtml(resolvedShop?.name || "Payslip Statement")}</p>
            ${resolvedShop?.address_line ? `<p class="shop-meta">${escapeHtml(resolvedShop.address_line)}</p>` : ""}
            ${resolvedShop?.contact_number ? `<p class="shop-meta">${escapeHtml(resolvedShop.contact_number)}</p>` : ""}
          </div>
        </div>
        <div class="doc-meta">
          <p class="doc-title">PAYSLIP</p>
          <p class="doc-sub">
            #${escapeHtml(payslip.id)}
            <span class="badge">${escapeHtml(statusLabel)}</span>
          </p>
          ${payslip.paid_at ? `<p class="doc-sub">Paid: ${escapeHtml(formatDateTime(payslip.paid_at))}</p>` : ""}
        </div>
      </div>

      <div class="employee-bar">
        <div>
          <strong>Employee:</strong> ${escapeHtml(workerName)}${
            payslip.username && payslip.full_name
              ? ` <span class="muted">(@${escapeHtml(payslip.username)})</span>`
              : ""
          }
        </div>
        <div>
          <strong>Period:</strong> ${escapeHtml(periodLabel)}
          <span class="mono muted">(${escapeHtml(payslip.period_start)} to ${escapeHtml(payslip.period_end)})</span>
        </div>
      </div>

      <div class="rates-grid">${ratesHtml}</div>

      <div class="summary-grid">
        <div class="panel">
          <p class="panel-title">Earnings &amp; Commissions</p>
          <div class="line-row">
            <span>Basic Pay (${escapeHtml(payslip.total_days)}d)</span>
            <span class="num">${escapeHtml(formatCurrency(payslip.basic_pay))}</span>
          </div>
          <div class="line-row">
            <span>Overtime (${escapeHtml(payslip.total_ot_hours)}h)</span>
            <span class="num">${escapeHtml(formatCurrency(payslip.ot_pay))}</span>
          </div>
          ${commissionsHtml}
          <div class="line-row total-row">
            <span>Gross Pay</span>
            <span class="num">${escapeHtml(formatCurrency(payslip.gross_pay))}</span>
          </div>
        </div>

        <div class="panel">
          <p class="panel-title">Adjustments &amp; Net Pay</p>
          <div class="line-row">
            <span>Additions (Bonus)</span>
            <span class="num">+${escapeHtml(formatCurrency(payslip.total_additions))}</span>
          </div>
          <div class="line-row">
            <span>Deductions (CA / Shortage)</span>
            <span class="num">−${escapeHtml(formatCurrency(payslip.total_deductions))}</span>
          </div>
          ${adjustmentsListHtml}
          <div class="net-box">
            <span class="net-label">Net Pay</span>
            <span class="net-value">${escapeHtml(formatCurrency(payslip.net_pay))}</span>
          </div>
        </div>
      </div>

      ${
        includeDailyBreakdown && breakdown.length > 0
          ? `<div class="section-heading">Daily Breakdown (${breakdown.length} day${breakdown.length === 1 ? "" : "s"})</div>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Days</th>
                  <th>OT</th>
                  <th class="comm-head">Commissions</th>
                  <th>Basic</th>
                  <th>OT Pay</th>
                  <th>Comm.</th>
                  <th>Day Total</th>
                </tr>
              </thead>
              <tbody>${breakdownRowsHtml}</tbody>
            </table>`
          : ""
      }

      ${
        payslip.notes
          ? `<div class="notes-box"><strong>Notes:</strong> ${escapeHtml(payslip.notes)}</div>`
          : ""
      }

      <div class="signatures">
        <div class="sig-box">Prepared by</div>
        <div class="sig-box">Received by: ${escapeHtml(workerName)} (Signature &amp; Date)</div>
      </div>
    </div>
  </body>
</html>`;
}

/**
 * Opens a browser popup tab formatted for thermal paper (58 mm / 80 mm).
 */
export function printPayslipThermal(
  payslip,
  adjustments = [],
  shop = null,
  options = {}
) {
  const newPage = window.open("", "_blank", "width=460,height=760");
  if (!newPage) {
    console.warn(
      "printPayslipThermal: window.open() returned null. The popup may have been blocked by the browser."
    );
    return;
  }
  newPage.document.open();
  newPage.document.write(
    buildPayslipThermalDocument(payslip, adjustments, shop, options)
  );
  newPage.document.close();
}

/**
 * Opens a browser popup tab formatted for Half Letter Landscape (8.5in × 5.5in).
 */
export function printPayslipHalfLetter(
  payslip,
  adjustments = [],
  shop = null,
  options = {}
) {
  const newPage = window.open("", "_blank", "width=960,height=680");
  if (!newPage) {
    console.warn(
      "printPayslipHalfLetter: window.open() returned null. The popup may have been blocked by the browser."
    );
    return;
  }
  newPage.document.open();
  newPage.document.write(
    buildPayslipHalfLetterDocument(payslip, adjustments, shop, options)
  );
  newPage.document.close();
}
