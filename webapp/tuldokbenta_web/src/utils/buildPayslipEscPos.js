/**
 * buildPayslipEscPos.js — Pure ESC/POS byte builder for thermal payslips.
 *
 * Converts a payslip, optional adjustments list, and optional shop profile
 * into a Uint8Array of ESC/POS printer commands. Uses Latin-1 single-byte
 * encoding with ASCII-safe currency/operators so thermal printers never render
 * `?` for peso signs (`₱`), multiplication signs (`×`), or en/em dashes.
 */
import { ADJUSTMENT_TYPE_META, PAYSLIP_STATUS_META } from "../hooks/usePayroll";
import { deriveCols } from "./buildEscPos";
import {
  ALIGN_CENTER,
  ALIGN_LEFT,
  BOLD_OFF,
  BOLD_ON,
  FEED_CUT,
  INIT,
  LF,
} from "./escposCommands";
import { formatDateTime, formatRangeLabel } from "./format";

function latin1Bytes(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    const cp = str.charCodeAt(i);
    bytes.push(cp <= 255 ? cp : 0x3f);
  }
  return bytes;
}

function toAsciiSafe(str) {
  return String(str ?? "")
    .replace(/\u20B1/g, "PHP ")
    .replace(/\u00D7/g, "x")
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u2192/g, "->")
    .replace(/\u00B7/g, "-");
}

function formatMoneyAscii(value) {
  const num = Number(value ?? 0);
  return Number.isFinite(num) ? num.toFixed(2) : "0.00";
}

function truncate(str, cols) {
  return str.length <= cols ? str : str.slice(0, cols);
}

function wordWrap(str, cols) {
  const safe = toAsciiSafe(str);
  if (!safe) return [];
  const result = [];
  const words = safe.split(/\s+/).filter(Boolean);
  let current = "";

  for (const word of words) {
    if (word.length > cols) {
      if (current) {
        result.push(current);
        current = "";
      }
      for (let i = 0; i < word.length; i += cols) {
        const piece = word.slice(i, i + cols);
        if (piece.length === cols) {
          result.push(piece);
        } else {
          current = piece;
        }
      }
      continue;
    }

    if (current === "") {
      current = word;
    } else if (current.length + 1 + word.length <= cols) {
      current += ` ${word}`;
    } else {
      result.push(current);
      current = word;
    }
  }

  if (current) result.push(current);
  return result;
}

function leftRight(left, right, cols) {
  const lSafe = toAsciiSafe(left);
  const r = truncate(toAsciiSafe(right), cols);
  const available = cols - r.length - 1;
  if (available <= 0) return r.padStart(cols);
  const l = truncate(lSafe, available);
  const spaces = cols - l.length - r.length;
  return l + " ".repeat(Math.max(1, spaces)) + r;
}

function wrapLeftRight(left, right, cols) {
  const r = truncate(toAsciiSafe(right), cols);
  const available = cols - r.length - 1;
  if (available <= 0) return [r.padStart(cols)];
  const wrapped = wordWrap(left, available);
  if (wrapped.length === 0) return [r.padStart(cols)];
  const first = wrapped[0];
  const spaces = cols - first.length - r.length;
  const out = [first + " ".repeat(Math.max(1, spaces)) + r];
  for (let i = 1; i < wrapped.length; i++) {
    out.push(wrapped[i]);
  }
  return out;
}

function pushCmdRaw(buf, bytes) {
  for (let i = 0; i < bytes.length; i++) buf.push(bytes[i]);
}

function pushLine(buf, text) {
  for (const b of latin1Bytes(toAsciiSafe(text))) buf.push(b);
  buf.push(LF);
}

function commissionItemsFor(payslip) {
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
}

/**
 * Build a complete ESC/POS byte sequence for a thermal payslip.
 *
 * @param {Object} payslip
 * @param {Array}  [adjustments=[]]
 * @param {Object} [shop=null]
 * @param {Object} [options={}]
 * @param {Uint8Array|number[]|null} [options.logoBytes=null]
 * @param {boolean} [options.includeDailyBreakdown=true]
 * @returns {Uint8Array}
 */
export function buildPayslipEscPos(
  payslip,
  adjustments = [],
  shop = null,
  { logoBytes = null, includeDailyBreakdown = true } = {}
) {
  const cols = deriveCols(shop?.receipt_paper_width_mm);
  const buf = [];
  const sep = "-".repeat(cols);

  const shopName = shop?.name || payslip?.shop_name || "";
  const workerName = payslip?.full_name || payslip?.username || "Worker";
  const statusLabel =
    PAYSLIP_STATUS_META[payslip?.status]?.label ?? String(payslip?.status ?? "");
  const attachedAdjustments =
    Array.isArray(adjustments) && adjustments.length > 0
      ? adjustments
      : Array.isArray(payslip?.adjustments)
        ? payslip.adjustments
        : [];
  const breakdown = Array.isArray(payslip?.daily_breakdown)
    ? payslip.daily_breakdown
    : [];
  const commissions = commissionItemsFor(payslip);

  // Initialize
  pushCmdRaw(buf, INIT);

  // Optional shop header
  const hasLogo = logoBytes && logoBytes.length > 0;
  if (hasLogo || shopName || shop?.address_line || shop?.contact_number) {
    pushCmdRaw(buf, ALIGN_CENTER);
    if (hasLogo) {
      pushCmdRaw(buf, logoBytes);
      buf.push(LF);
    }
    if (shopName) {
      pushCmdRaw(buf, BOLD_ON);
      for (const line of wordWrap(shopName, cols)) pushLine(buf, line);
      pushCmdRaw(buf, BOLD_OFF);
    }
    if (shop?.address_line) {
      for (const line of wordWrap(shop.address_line, cols)) pushLine(buf, line);
    }
    if (shop?.contact_number) {
      for (const line of wordWrap(shop.contact_number, cols)) pushLine(buf, line);
    }
    buf.push(LF);
  }

  // Document heading
  pushCmdRaw(buf, ALIGN_CENTER);
  pushCmdRaw(buf, BOLD_ON);
  pushLine(buf, "PAYSLIP");
  pushCmdRaw(buf, BOLD_OFF);
  pushCmdRaw(buf, ALIGN_LEFT);

  pushLine(buf, sep);
  pushLine(buf, leftRight(`Payslip #${payslip?.id ?? ""}`, statusLabel, cols));
  for (const line of wordWrap(`Worker: ${workerName}`, cols)) {
    pushLine(buf, line);
  }
  const periodRange = toAsciiSafe(
    formatRangeLabel(payslip?.period_start, payslip?.period_end)
  );
  for (const line of wordWrap(`Period: ${periodRange}`, cols)) {
    pushLine(buf, line);
  }
  pushLine(
    buf,
    truncate(`${payslip?.period_start ?? ""} to ${payslip?.period_end ?? ""}`, cols)
  );
  if (payslip?.paid_at) {
    for (const line of wordWrap(`Paid: ${formatDateTime(payslip.paid_at)}`, cols)) {
      pushLine(buf, line);
    }
  }

  // Rate Snapshots
  pushLine(buf, sep);
  pushCmdRaw(buf, BOLD_ON);
  pushLine(buf, "RATES");
  pushCmdRaw(buf, BOLD_OFF);
  pushLine(
    buf,
    leftRight("Daily Rate", `${formatMoneyAscii(payslip?.daily_rate_snapshot)}/d`, cols)
  );
  pushLine(
    buf,
    leftRight("OT Rate", `${formatMoneyAscii(payslip?.ot_hourly_rate_snapshot)}/h`, cols)
  );
  if (
    Array.isArray(payslip?.commission_rates_snapshot) &&
    payslip.commission_rates_snapshot.length > 0
  ) {
    for (const cr of payslip.commission_rates_snapshot) {
      const value =
        cr.is_enabled === false
          ? "Disabled"
          : cr.calc_mode === "fixed_amount"
            ? "Per-item"
            : `${formatMoneyAscii(cr.rate)}/${cr.unit_label}`;
      for (const row of wrapLeftRight(`${cr.name} Rate`, value, cols)) {
        pushLine(buf, row);
      }
    }
  } else {
    pushLine(
      buf,
      leftRight("Fold Rate", `${formatMoneyAscii(payslip?.fold_rate_snapshot)}/fold`, cols)
    );
  }

  // Earnings & Commissions
  pushLine(buf, sep);
  pushCmdRaw(buf, BOLD_ON);
  pushLine(buf, "EARNINGS");
  pushCmdRaw(buf, BOLD_OFF);
  pushLine(
    buf,
    leftRight(`Basic (${payslip?.total_days ?? 0}d)`, formatMoneyAscii(payslip?.basic_pay), cols)
  );
  pushLine(
    buf,
    leftRight(`OT (${payslip?.total_ot_hours ?? 0}h)`, formatMoneyAscii(payslip?.ot_pay), cols)
  );

  if (commissions.length > 0) {
    for (const c of commissions) {
      for (const row of wrapLeftRight(c.name, formatMoneyAscii(c.total_amount), cols)) {
        pushLine(buf, row);
      }
      const detail =
        c.calc_mode === "fixed_amount"
          ? "(per-item share)"
          : `(${c.total_units} ${c.unit_label} x ${formatMoneyAscii(c.rate)})`;
      for (const line of wordWrap(`  ${detail}`, cols)) {
        pushLine(buf, line);
      }
    }
  } else {
    pushLine(
      buf,
      leftRight(
        "Commissions",
        formatMoneyAscii(payslip?.total_commission ?? payslip?.fold_commission),
        cols
      )
    );
  }

  pushCmdRaw(buf, BOLD_ON);
  pushLine(
    buf,
    leftRight("Gross Pay", formatMoneyAscii(payslip?.gross_pay), cols)
  );
  pushCmdRaw(buf, BOLD_OFF);

  // Adjustments & CA
  if (attachedAdjustments.length > 0) {
    pushLine(buf, sep);
    pushCmdRaw(buf, BOLD_ON);
    pushLine(buf, "ADJUSTMENTS & CA");
    pushCmdRaw(buf, BOLD_OFF);
    for (const adj of attachedAdjustments) {
      const meta = ADJUSTMENT_TYPE_META[adj?.type] ?? {
        label: adj?.type ?? "Adjustment",
        isAddition: false,
      };
      const sign = meta.isAddition ? "+" : "-";
      const left = `${adj?.adjustment_date ?? ""} ${meta.label}`.trim();
      const right = `${sign}${formatMoneyAscii(adj?.amount)}`;
      for (const row of wrapLeftRight(left, right, cols)) {
        pushLine(buf, row);
      }
      if (adj?.notes) {
        for (const line of wordWrap(`  ${adj.notes}`, cols)) {
          pushLine(buf, line);
        }
      }
    }
  }

  // Totals
  pushLine(buf, sep);
  pushLine(
    buf,
    leftRight("Additions", `+${formatMoneyAscii(payslip?.total_additions)}`, cols)
  );
  pushLine(
    buf,
    leftRight("Deductions", `-${formatMoneyAscii(payslip?.total_deductions)}`, cols)
  );

  // Net Pay
  pushLine(buf, sep);
  pushCmdRaw(buf, BOLD_ON);
  pushLine(
    buf,
    leftRight("NET PAY", `PHP ${formatMoneyAscii(payslip?.net_pay)}`, cols)
  );
  pushCmdRaw(buf, BOLD_OFF);
  pushLine(buf, sep);

  // Optional Daily Breakdown
  if (includeDailyBreakdown && breakdown.length > 0) {
    pushCmdRaw(buf, BOLD_ON);
    pushLine(buf, `DAILY BREAKDOWN (${breakdown.length}d)`);
    pushCmdRaw(buf, BOLD_OFF);
    for (const row of breakdown) {
      const left = `${row.work_date} ${row.day_fraction}d/${row.ot_hours}h`;
      pushLine(buf, leftRight(left, formatMoneyAscii(row.day_total), cols));
      const commTotal = Number(row.day_commission_total ?? row.fold_commission ?? 0);
      if (commTotal > 0) {
        pushLine(
          buf,
          truncate(`  Comm: ${formatMoneyAscii(commTotal)}`, cols)
        );
      }
    }
    pushLine(buf, sep);
  }

  // Notes
  if (payslip?.notes) {
    pushCmdRaw(buf, BOLD_ON);
    pushLine(buf, "NOTES");
    pushCmdRaw(buf, BOLD_OFF);
    for (const line of wordWrap(payslip.notes, cols)) {
      pushLine(buf, line);
    }
    pushLine(buf, sep);
  }

  // Signature line
  buf.push(LF, LF);
  pushLine(buf, truncate(`Received by: ${"_".repeat(Math.max(4, cols - 13))}`, cols));
  for (const line of wordWrap(workerName, cols)) {
    pushLine(buf, line);
  }

  // Feed & cut
  buf.push(LF, LF, LF);
  pushCmdRaw(buf, FEED_CUT);

  return new Uint8Array(buf);
}
