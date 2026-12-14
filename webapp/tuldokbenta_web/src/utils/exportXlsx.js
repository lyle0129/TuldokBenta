// utils/exportXlsx.js
// Client-side XLSX workbook builders and browser download helper via ExcelJS.
// ExcelJS is loaded dynamically inside the builders so it code-splits into its
// own async chunk and never bloats the initial bundle.

import { localRangeBounds } from "./dateRange";
import { saleTotal } from "./format";
import { BASIS_LABELS, PNL_BASIS, normalizeExpenseDate, round2 } from "./pnlMetrics";
import { isPaidAsOf } from "./reportMetrics";

export const CURRENCY_FORMAT = "₱#,##0.00";
export const PERCENT_FORMAT = "0.0%";
export const INTEGER_FORMAT = "#,##0";

const HEADER_FILL = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFEFF6FF" },
};

const SECTION_FILL = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF1F5F9" },
};

const TOTAL_FILL = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF8FAFC" },
};

const HEADER_FONT = { bold: true, color: { argb: "FF0F172A" } };
const TITLE_FONT = { bold: true, size: 13, color: { argb: "FF0F172A" } };
const TOTAL_FONT = { bold: true, color: { argb: "FF0F172A" } };
const MUTED_FONT = { italic: true, color: { argb: "FF475569" } };

const SOURCE_LABELS = {
  manual: "Manual",
  csv_import: "CSV Import",
  payroll: "Payroll",
};

const loadExcelJS = async () => {
  const mod = await import("exceljs");
  if (mod?.Workbook) return mod;
  if (mod?.default?.Workbook) return mod.default;
  if (mod?.default?.default?.Workbook) return mod.default.default;
  return mod.default || mod;
};

/**
 * Sanitizes a shop slug (or name) for safe cross-platform XLSX filenames.
 *
 * @param {string|null|undefined} value
 * @param {string} [fallback]
 * @returns {string}
 */
export const sanitizeSlug = (value, fallback = "shop") => {
  const cleaned = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || fallback;
};

export const buildSalesReportFilename = ({ shop, from, to } = {}) => {
  const slug = sanitizeSlug(shop?.slug || shop?.name, "shop");
  return `${slug}-sales-report-${from || "all"}-to-${to || "all"}.xlsx`;
};

export const buildPnlReportFilename = ({ shop, basis, from, to } = {}) => {
  const slug = sanitizeSlug(shop?.slug || shop?.name, "shop");
  const activeBasis =
    basis === PNL_BASIS.ACCRUAL ? PNL_BASIS.ACCRUAL : PNL_BASIS.CASH;
  return `${slug}-pnl-${activeBasis}-${from || "all"}-to-${to || "all"}.xlsx`;
};

const formatDateTimeCell = (value) => {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
};

const summarizeSaleItems = (sale) => {
  const items = Array.isArray(sale?.items) ? sale.items : [];
  if (items.length === 0) return "—";
  return items
    .map((line) => {
      const label = line?.service_name || line?.item_name || "Item";
      const qty = Number(line?.qty ?? 1);
      return `${label} ×${qty}`;
    })
    .join(", ");
};

const styleHeaderRow = (row) => {
  row.eachCell((cell) => {
    cell.font = HEADER_FONT;
    cell.fill = HEADER_FILL;
    cell.border = {
      bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
    };
  });
};

const styleTotalRow = (row) => {
  row.eachCell((cell) => {
    cell.font = TOTAL_FONT;
    cell.fill = TOTAL_FILL;
    cell.border = {
      top: { style: "thin", color: { argb: "FF94A3B8" } },
      bottom: { style: "double", color: { argb: "FF94A3B8" } },
    };
  });
};

const applyColumnFormats = (row, formats) => {
  for (const [colIdx, fmt] of Object.entries(formats)) {
    const cell = row.getCell(Number(colIdx));
    if (typeof cell.value === "number") {
      cell.numFmt = fmt;
    }
  }
};

const autoFitColumns = (sheet, { minWidth = 10, maxWidth = 44 } = {}) => {
  sheet.columns.forEach((column) => {
    let maxLen = minWidth;
    column.eachCell({ includeEmpty: false }, (cell) => {
      const raw = cell.value;
      let text = "";
      if (raw === null || raw === undefined) {
        text = "";
      } else if (typeof raw === "number") {
        const fmt = cell.numFmt || "";
        if (fmt.includes("%")) {
          text = `${(raw * 100).toFixed(1)}%`;
        } else if (fmt.includes("₱")) {
          text = `₱${raw.toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`;
        } else {
          text = String(raw);
        }
      } else if (typeof raw === "object" && Array.isArray(raw.richText)) {
        text = raw.richText.map((part) => part.text).join("");
      } else {
        text = String(raw);
      }

      const longestLine = text
        .split(/\r?\n/)
        .reduce((longest, line) => Math.max(longest, line.length), 0);
      if (longestLine + 3 > maxLen) {
        maxLen = longestLine + 3;
      }
    });
    column.width = Math.min(maxWidth, Math.max(minWidth, maxLen));
  });
};

const addFrozenHeaderSheet = (workbook, name, headers) => {
  const sheet = workbook.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  const headerRow = sheet.addRow(headers);
  styleHeaderRow(headerRow);
  return sheet;
};

const populateSalesSheet = (sheet, sales, rangeEnd, { includeItems = true } = {}) => {
  const headers = includeItems
    ? [
        "Invoice",
        "Customer",
        "Created At",
        "Paid At",
        "Payment Method",
        "Status",
        "Total",
        "Items Summary",
      ]
    : ["Invoice", "Customer", "Created At", "Paid At", "Payment Method", "Status", "Total"];

  const headerRow = sheet.addRow(headers);
  styleHeaderRow(headerRow);

  let totalAmount = 0;
  for (const sale of sales) {
    const amount = round2(saleTotal(sale));
    totalAmount += amount;
    const paid = rangeEnd ? isPaidAsOf(sale, rangeEnd) : Boolean(sale?.paid_at);
    const values = [
      sale?.invoice_number || (sale?.id != null ? `#${sale.id}` : "—"),
      sale?.customer_name || "Walk-in",
      formatDateTimeCell(sale?.created_at),
      formatDateTimeCell(sale?.paid_at),
      sale?.paid_using || "—",
      paid ? "PAID" : "UNPAID",
      amount,
    ];
    if (includeItems) {
      values.push(summarizeSaleItems(sale));
    }
    const row = sheet.addRow(values);
    applyColumnFormats(row, { 7: CURRENCY_FORMAT });
  }

  const totalValues = [
    "Total",
    `${sales.length} ${sales.length === 1 ? "sale" : "sales"}`,
    "",
    "",
    "",
    "",
    round2(totalAmount),
  ];
  if (includeItems) totalValues.push("");
  const totalRow = sheet.addRow(totalValues);
  styleTotalRow(totalRow);
  applyColumnFormats(totalRow, { 7: CURRENCY_FORMAT });
};

/**
 * Builds the 4-sheet ExcelJS workbook for `/reporting` (Sales Report).
 *
 * @param {object} params
 * @param {object} params.analytics
 * @param {object[]} [params.booked]
 * @param {object[]} [params.carriedOver]
 * @param {string} params.from
 * @param {string} params.to
 * @param {{ id?: number, name?: string, slug?: string }|null} [params.shop]
 * @param {Array<{ code: string, label: string }>} [params.paymentMethods]
 */
export const buildSalesReportWorkbook = async ({
  analytics = {},
  booked,
  carriedOver,
  from,
  to,
  shop = null,
  paymentMethods = [],
} = {}) => {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "TuldokBenta";
  workbook.created = new Date();

  const bookedSales = Array.isArray(booked)
    ? booked
    : analytics?.booked?.sales ?? [];
  const carriedOverSales = Array.isArray(carriedOver)
    ? carriedOver
    : analytics?.carriedOver?.sales ?? [];
  const rangeEnd =
    analytics?.rangeEnd ?? (from && to ? localRangeBounds(from, to).end : null);

  const methodNames = new Map(
    (paymentMethods || []).map((m) => [m.code, m.label || m.code])
  );
  const labelForMethod = (code) => {
    if (!code) return "Unspecified";
    return methodNames.get(code) || code;
  };

  // 1. Summary
  const summarySheet = workbook.addWorksheet("Summary");
  const titleRow = summarySheet.addRow(["Sales Report Summary"]);
  titleRow.getCell(1).font = TITLE_FONT;
  summarySheet.addRow(["Shop Name", shop?.name || "All Shops"]);
  summarySheet.addRow(["Date Range", `${from || "—"} to ${to || "—"}`]);
  summarySheet.addRow([]);

  const metricsHeader = summarySheet.addRow(["Metric", "Count", "Total"]);
  styleHeaderRow(metricsHeader);

  const metricRows = [
    ["Collected", analytics?.collected?.count ?? 0, round2(analytics?.collected?.total ?? 0)],
    [
      "  From this range's bookings",
      analytics?.collected?.thisRange?.count ?? 0,
      round2(analytics?.collected?.thisRange?.total ?? 0),
    ],
    [
      "  From earlier bookings",
      analytics?.collected?.earlier?.count ?? 0,
      round2(analytics?.collected?.earlier?.total ?? 0),
    ],
    ["Booked", analytics?.booked?.count ?? 0, round2(analytics?.booked?.total ?? 0)],
    [
      "  Paid (as of range end)",
      analytics?.booked?.paid?.count ?? 0,
      round2(analytics?.booked?.paid?.total ?? 0),
    ],
    [
      "  Still unpaid (as of range end)",
      analytics?.booked?.unpaid?.count ?? 0,
      round2(analytics?.booked?.unpaid?.total ?? 0),
    ],
    [
      "Outstanding (as of range end)",
      analytics?.outstanding?.count ?? 0,
      round2(analytics?.outstanding?.total ?? 0),
    ],
    [
      "  Carried in, still owed",
      analytics?.carriedOver?.stillOwed?.count ?? 0,
      round2(analytics?.carriedOver?.stillOwed?.total ?? 0),
    ],
    [
      "  Opened in range, unpaid",
      analytics?.booked?.unpaid?.count ?? 0,
      round2(analytics?.booked?.unpaid?.total ?? 0),
    ],
  ];

  for (const values of metricRows) {
    const row = summarySheet.addRow(values);
    applyColumnFormats(row, { 2: INTEGER_FORMAT, 3: CURRENCY_FORMAT });
    if (!String(values[0]).startsWith("  ")) {
      row.getCell(1).font = { bold: true };
    }
  }

  summarySheet.addRow([]);
  const paymentTitle = summarySheet.addRow(["Payment Breakdown"]);
  paymentTitle.getCell(1).font = HEADER_FONT;
  paymentTitle.getCell(1).fill = SECTION_FILL;
  const paymentHeader = summarySheet.addRow(["Method", "Count", "Total"]);
  styleHeaderRow(paymentHeader);

  const paymentEntries = Object.entries(analytics?.payments || {}).sort(
    ([, a], [, b]) => (b?.total || 0) - (a?.total || 0)
  );

  let payCountSum = 0;
  let payTotalSum = 0;
  if (paymentEntries.length === 0) {
    const emptyRow = summarySheet.addRow(["No payments in this range", 0, 0]);
    applyColumnFormats(emptyRow, { 2: INTEGER_FORMAT, 3: CURRENCY_FORMAT });
  } else {
    for (const [code, stats] of paymentEntries) {
      const count = Number(stats?.count || 0);
      const total = round2(stats?.total || 0);
      payCountSum += count;
      payTotalSum += total;
      const row = summarySheet.addRow([labelForMethod(code), count, total]);
      applyColumnFormats(row, { 2: INTEGER_FORMAT, 3: CURRENCY_FORMAT });
    }
  }
  const paymentTotalRow = summarySheet.addRow([
    "Total",
    payCountSum,
    round2(payTotalSum),
  ]);
  styleTotalRow(paymentTotalRow);
  applyColumnFormats(paymentTotalRow, { 2: INTEGER_FORMAT, 3: CURRENCY_FORMAT });
  autoFitColumns(summarySheet);

  // 2. Services & Items
  const linesSheet = addFrozenHeaderSheet(workbook, "Services & Items", [
    "Type",
    "Name",
    "Qty",
    "Revenue",
  ]);
  const services = analytics?.lines?.services || [];
  const items = analytics?.lines?.items || [];
  let linesQtySum = 0;
  let linesRevSum = 0;

  for (const s of services) {
    const qty = Number(s?.qty || 0);
    const rev = round2(s?.total || 0);
    linesQtySum += qty;
    linesRevSum += rev;
    const row = linesSheet.addRow(["Service", s?.name || "—", qty, rev]);
    applyColumnFormats(row, { 3: INTEGER_FORMAT, 4: CURRENCY_FORMAT });
  }
  for (const item of items) {
    const qty = Number(item?.qty || 0);
    const rev = round2(item?.total || 0);
    linesQtySum += qty;
    linesRevSum += rev;
    const row = linesSheet.addRow(["Item", item?.name || "—", qty, rev]);
    applyColumnFormats(row, { 3: INTEGER_FORMAT, 4: CURRENCY_FORMAT });
  }
  const linesTotalRow = linesSheet.addRow([
    "Total",
    "",
    linesQtySum,
    round2(linesRevSum),
  ]);
  styleTotalRow(linesTotalRow);
  applyColumnFormats(linesTotalRow, { 3: INTEGER_FORMAT, 4: CURRENCY_FORMAT });
  autoFitColumns(linesSheet);

  // 3. Booked Sales
  const bookedSheet = workbook.addWorksheet("Booked Sales", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  populateSalesSheet(bookedSheet, bookedSales, rangeEnd, { includeItems: true });
  autoFitColumns(bookedSheet);

  // 4. Carried Over Sales
  const carriedSheet = workbook.addWorksheet("Carried Over Sales", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  populateSalesSheet(carriedSheet, carriedOverSales, rangeEnd, {
    includeItems: true,
  });
  autoFitColumns(carriedSheet);

  return workbook;
};

/**
 * Builds the 5-sheet ExcelJS workbook for `/financial-report` (Consolidated P&L).
 *
 * @param {object} params
 * @param {object} params.pnl
 * @param {"cash"|"accrual"} [params.basis]
 * @param {string} params.from
 * @param {string} params.to
 * @param {{ id?: number, name?: string, slug?: string }|null} [params.shop]
 * @param {"daily"|"weekly"|"monthly"|"yearly"} [params.granularity]
 * @param {object[]} [params.filteredSales]
 * @param {object[]} [params.filteredExpenses]
 */
export const buildPnlReportWorkbook = async ({
  pnl = {},
  basis,
  from,
  to,
  shop = null,
  granularity = "daily",
  filteredSales,
  filteredExpenses,
} = {}) => {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "TuldokBenta";
  workbook.created = new Date();

  const activeBasis =
    basis === PNL_BASIS.ACCRUAL || pnl?.basis === PNL_BASIS.ACCRUAL
      ? PNL_BASIS.ACCRUAL
      : PNL_BASIS.CASH;
  const basisLabel =
    pnl?.basisLabel && (!basis || basis === pnl.basis)
      ? pnl.basisLabel
      : BASIS_LABELS[activeBasis];

  const salesRows = Array.isArray(filteredSales)
    ? filteredSales
    : pnl?.activeSales ?? [];
  const expenseRows = Array.isArray(filteredExpenses)
    ? filteredExpenses
    : pnl?.filteredExpenses ?? [];
  const trendRows = Array.isArray(pnl?.trend) ? pnl.trend : [];
  const categoryRows = Array.isArray(pnl?.categoryBreakdown)
    ? pnl.categoryBreakdown
    : [];
  const rangeEnd =
    pnl?.rangeEnd ?? (from && to ? localRangeBounds(from, to).end : null);

  const grossSales = round2(pnl?.grossSales ?? 0);
  const totalExpenses = round2(pnl?.totalExpenses ?? 0);
  const netProfit = round2(pnl?.netProfit ?? grossSales - totalExpenses);
  const netMarginPct =
    pnl?.netMarginPct !== undefined
      ? pnl.netMarginPct
      : grossSales === 0
      ? null
      : round2((netProfit / grossSales) * 100);

  // 1. Executive Summary
  const summarySheet = workbook.addWorksheet("Executive Summary");
  const titleRow = summarySheet.addRow([
    "Consolidated Profit & Loss — Executive Summary",
  ]);
  titleRow.getCell(1).font = TITLE_FONT;
  summarySheet.addRow(["Shop Name", shop?.name || "All Shops"]);
  summarySheet.addRow(["Date Range", `${from || "—"} to ${to || "—"}`]);
  const basisRow = summarySheet.addRow(["Active Basis", basisLabel]);
  basisRow.getCell(2).font = { bold: true };
  summarySheet.addRow(["Trend Granularity", granularity]);
  summarySheet.addRow([]);

  const summaryHeader = summarySheet.addRow(["Metric", "Amount / Rate", "Notes"]);
  styleHeaderRow(summaryHeader);

  const summaryItems = [
    [
      "Gross Sales",
      grossSales,
      `${pnl?.grossCount ?? salesRows.length} sales (${basisLabel})`,
      CURRENCY_FORMAT,
      true,
    ],
    [
      "Collected Reference",
      round2(pnl?.collectedTotal ?? 0),
      `${pnl?.collectedCount ?? 0} paid in range`,
      CURRENCY_FORMAT,
      false,
    ],
    [
      "Booked Reference",
      round2(pnl?.bookedTotal ?? 0),
      `${pnl?.bookedCount ?? 0} opened in range`,
      CURRENCY_FORMAT,
      false,
    ],
    [
      "Outstanding Reference",
      round2(pnl?.outstandingTotal ?? 0),
      `${pnl?.outstandingCount ?? 0} unpaid as of ${to || "range end"}`,
      CURRENCY_FORMAT,
      false,
    ],
    [
      "Total Expenses",
      totalExpenses,
      `${pnl?.expenseCount ?? expenseRows.length} entries`,
      CURRENCY_FORMAT,
      true,
    ],
    [
      "  Regular Expenses",
      round2(pnl?.regularExpensesTotal ?? 0),
      `${pnl?.regularExpensesCount ?? 0} entries`,
      CURRENCY_FORMAT,
      false,
    ],
    [
      "  Adjustments / Reversals",
      round2(pnl?.adjustmentExpensesTotal ?? 0),
      `${pnl?.adjustmentExpensesCount ?? 0} entries`,
      CURRENCY_FORMAT,
      false,
    ],
    [
      "Net Profit / (Loss)",
      netProfit,
      "Gross Sales − Total Expenses",
      CURRENCY_FORMAT,
      true,
    ],
    [
      "Net Margin %",
      netMarginPct !== null && netMarginPct !== undefined
        ? netMarginPct / 100
        : "—",
      grossSales === 0 ? "No gross sales in range" : "Net Profit ÷ Gross Sales",
      PERCENT_FORMAT,
      true,
    ],
  ];

  for (const [label, value, note, fmt, bold] of summaryItems) {
    const row = summarySheet.addRow([label, value, note]);
    if (bold) {
      row.getCell(1).font = { bold: true };
      row.getCell(2).font = { bold: true };
    }
    if (typeof value === "number") {
      row.getCell(2).numFmt = fmt;
    }
  }
  autoFitColumns(summarySheet);

  // 2. Period Trend
  const trendSheet = addFrozenHeaderSheet(workbook, "Period Trend", [
    "Period",
    "Gross Sales",
    "Expenses",
    "Net Profit / (Loss)",
  ]);
  let trendGrossSum = 0;
  let trendExpSum = 0;
  let trendNetSum = 0;
  for (const point of trendRows) {
    const g = round2(point?.gross ?? 0);
    const e = round2(point?.expenses ?? 0);
    const n = round2(point?.net ?? g - e);
    trendGrossSum += g;
    trendExpSum += e;
    trendNetSum += n;
    const row = trendSheet.addRow([
      point?.displayPeriod || point?.period || "—",
      g,
      e,
      n,
    ]);
    applyColumnFormats(row, {
      2: CURRENCY_FORMAT,
      3: CURRENCY_FORMAT,
      4: CURRENCY_FORMAT,
    });
  }
  const trendTotalRow = trendSheet.addRow([
    "Total",
    round2(trendGrossSum),
    round2(trendExpSum),
    round2(trendNetSum),
  ]);
  styleTotalRow(trendTotalRow);
  applyColumnFormats(trendTotalRow, {
    2: CURRENCY_FORMAT,
    3: CURRENCY_FORMAT,
    4: CURRENCY_FORMAT,
  });
  const trendNoteRow = trendSheet.addRow([basisLabel, `Granularity: ${granularity}`]);
  trendNoteRow.getCell(1).font = MUTED_FONT;
  trendNoteRow.getCell(2).font = MUTED_FONT;
  autoFitColumns(trendSheet);

  // 3. Expenses by Category
  const catSheet = addFrozenHeaderSheet(workbook, "Expenses by Category", [
    "Category",
    "Count",
    "Total",
    "% of Expenses",
    "% of Gross",
  ]);
  for (const item of categoryRows) {
    const pctExp =
      item?.pctOfExpenses !== null && item?.pctOfExpenses !== undefined
        ? item.pctOfExpenses / 100
        : "—";
    const pctGross =
      item?.pctOfGross !== null && item?.pctOfGross !== undefined
        ? item.pctOfGross / 100
        : "—";
    const row = catSheet.addRow([
      item?.categoryName || "Uncategorized",
      Number(item?.count || 0),
      round2(item?.total ?? 0),
      pctExp,
      pctGross,
    ]);
    applyColumnFormats(row, {
      2: INTEGER_FORMAT,
      3: CURRENCY_FORMAT,
      4: PERCENT_FORMAT,
      5: PERCENT_FORMAT,
    });
  }
  const catTotalRow = catSheet.addRow([
    "Total",
    pnl?.expenseCount ?? expenseRows.length,
    totalExpenses,
    totalExpenses === 0 ? "—" : 1,
    grossSales === 0 ? "—" : totalExpenses / grossSales,
  ]);
  styleTotalRow(catTotalRow);
  applyColumnFormats(catTotalRow, {
    2: INTEGER_FORMAT,
    3: CURRENCY_FORMAT,
    4: PERCENT_FORMAT,
    5: PERCENT_FORMAT,
  });
  const catNoteRow = catSheet.addRow([basisLabel]);
  catNoteRow.getCell(1).font = MUTED_FONT;
  autoFitColumns(catSheet);

  // 4. Sales Detail
  const salesSheet = workbook.addWorksheet("Sales Detail", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  populateSalesSheet(salesSheet, salesRows, rangeEnd, { includeItems: false });
  const salesNoteRow = salesSheet.addRow([basisLabel]);
  salesNoteRow.getCell(1).font = MUTED_FONT;
  autoFitColumns(salesSheet);

  // 5. Expenses Detail
  const expSheet = addFrozenHeaderSheet(workbook, "Expenses Detail", [
    "Date",
    "Category",
    "Amount",
    "Source",
    "Adjustment",
    "Notes",
  ]);
  let expDetailSum = 0;
  for (const exp of expenseRows) {
    const amt = round2(exp?.amount ?? 0);
    expDetailSum += amt;
    const row = expSheet.addRow([
      normalizeExpenseDate(exp?.expense_date) || "—",
      exp?.category_name || "Uncategorized",
      amt,
      SOURCE_LABELS[exp?.source] || exp?.source || "Manual",
      exp?.is_adjustment ? "Yes" : "No",
      exp?.notes || "—",
    ]);
    applyColumnFormats(row, { 3: CURRENCY_FORMAT });
  }
  const expTotalRow = expSheet.addRow([
    "Total",
    `${expenseRows.length} ${expenseRows.length === 1 ? "entry" : "entries"}`,
    round2(expDetailSum),
    "",
    "",
    "",
  ]);
  styleTotalRow(expTotalRow);
  applyColumnFormats(expTotalRow, { 3: CURRENCY_FORMAT });
  const expNoteRow = expSheet.addRow([basisLabel]);
  expNoteRow.getCell(1).font = MUTED_FONT;
  autoFitColumns(expSheet);

  return workbook;
};

/**
 * Triggers a browser download of an ExcelJS workbook.
 *
 * @param {import("exceljs").Workbook} workbook
 * @param {string} filename
 */
export const downloadWorkbook = async (workbook, filename) => {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
};

export const exportSalesReportXlsx = async (params) => {
  const workbook = await buildSalesReportWorkbook(params);
  const filename = buildSalesReportFilename(params);
  await downloadWorkbook(workbook, filename);
  return filename;
};

export const exportPnlReportXlsx = async (params) => {
  const workbook = await buildPnlReportWorkbook(params);
  const filename = buildPnlReportFilename(params);
  await downloadWorkbook(workbook, filename);
  return filename;
};
