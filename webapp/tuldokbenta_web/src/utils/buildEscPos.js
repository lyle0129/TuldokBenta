/**
 * buildEscPos.js — Pure ESC/POS receipt byte builder
 *
 * Converts a sale object and optional shop object into a Uint8Array of
 * ESC/POS printer commands matching the layout of `printInvoice.js`.
 * No DOM access, no side effects.
 *
 * Text encoding is Latin-1 (ISO-8859-1): one byte per character, with `?`
 * substituted for any character outside the Latin-1 range (code point > 255).
 * TextEncoder is intentionally NOT used — it defaults to UTF-8, and thermal
 * printers expect single-byte encodings.
 */

import { displayLines } from './buildSaleItems';
import {
  INIT,
  ALIGN_CENTER,
  ALIGN_LEFT,
  BOLD_ON,
  BOLD_OFF,
  LF,
  FEED_CUT,
  COLS_58MM,
  COLS_80MM,
  RECEIPT_DISCLAIMER,
} from './escposCommands';

// ---------------------------------------------------------------------------
// Latin-1 encoding helpers
// ---------------------------------------------------------------------------

/**
 * Encode a string as Latin-1 bytes.
 * Characters with code points > 255 are replaced with `?` (0x3F).
 *
 * @param {string} str
 * @returns {number[]}
 */
function latin1Bytes(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    const cp = str.charCodeAt(i);
    bytes.push(cp <= 255 ? cp : 0x3f /* '?' */);
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Column-width helpers
// ---------------------------------------------------------------------------

/**
 * Derive the printer column count (Font A, 12-dot characters) from the paper
 * width in mm. Defaults to 58 mm when `widthMm` is absent, zero, or
 * non-numeric.
 *
 * Anchored on the two thermal rolls in the wild, so both hit their exact
 * hardware column counts:
 *   - 58 mm roll → 384 printable dots → 32 columns
 *   - 80 mm roll → 576 printable dots → 48 columns
 * Widths up to 58 mm scale from the 58 mm ratio; wider ones from the 80 mm
 * ratio. The result is monotonic in `widthMm` and never below 1.
 *
 * @param {number|string|null|undefined} widthMm
 * @returns {number}
 */
export function deriveCols(widthMm) {
  const mm = Number(widthMm) || 58;
  const cols = mm <= 58 ? (mm * COLS_58MM) / 58 : (mm * COLS_80MM) / 80;
  return Math.max(1, Math.floor(cols));
}

/**
 * Truncate a string to at most `cols` characters (Latin-1 bytes).
 *
 * @param {string} str
 * @param {number} cols
 * @returns {string}
 */
function truncate(str, cols) {
  if (str.length <= cols) return str;
  return str.slice(0, cols);
}

/**
 * Word-wrap a string into lines of at most `cols` characters each.
 * Splits on whitespace boundaries where possible; if a single word is longer
 * than `cols`, it is split across consecutive lines rather than silently dropped.
 *
 * @param {string} str
 * @param {number} cols
 * @returns {string[]}
 */
function wordWrap(str, cols) {
  if (!str) return [];

  const result = [];
  const words = String(str).split(/\s+/).filter(Boolean);
  let current = '';

  for (const word of words) {
    if (word.length > cols) {
      if (current) {
        result.push(current);
        current = '';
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

    if (current === '') {
      current = word;
    } else if (current.length + 1 + word.length <= cols) {
      current += ' ' + word;
    } else {
      result.push(current);
      current = word;
    }
  }

  if (current) result.push(current);
  return result;
}

/**
 * Right-align `right` and left-align `left` on a single line of `cols` chars.
 * Used for short fixed-label rows like `Total`.
 *
 * @param {string} left
 * @param {string} right
 * @param {number} cols
 * @returns {string}
 */
function leftRight(left, right, cols) {
  const r = truncate(right, cols);
  const available = cols - r.length - 1; // at least 1 space separator
  if (available <= 0) {
    return r.padStart(cols);
  }
  const l = truncate(left, available);
  const spaces = cols - l.length - r.length;
  return l + ' '.repeat(Math.max(1, spaces)) + r;
}

/**
 * Render a `left` label alongside a right-aligned `right` value, wrapping
 * `left` onto continuation lines when it does not fit beside `right` —
 * matching `display:flex; justify-content:space-between` in `printInvoice.js`.
 *
 * @param {string} left
 * @param {string} right
 * @param {number} cols
 * @returns {string[]}
 */
function wrapLeftRight(left, right, cols) {
  const r = truncate(right, cols);
  const available = cols - r.length - 1;
  if (available <= 0) {
    return [r.padStart(cols)];
  }

  const wrapped = wordWrap(left, available);
  if (wrapped.length === 0) {
    return [r.padStart(cols)];
  }

  const first = wrapped[0];
  const spaces = cols - first.length - r.length;
  const out = [first + ' '.repeat(Math.max(1, spaces)) + r];

  for (let i = 1; i < wrapped.length; i++) {
    out.push(wrapped[i]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Byte-sequence builder
// ---------------------------------------------------------------------------

/**
 * Append raw ESC/POS command or raster bytes without inserting a line-feed.
 * Commands must not emit trailing `LF`s — doing so produces spurious blank
 * lines on physical thermal printers.
 *
 * @param {number[]} buf
 * @param {number[]|Uint8Array} bytes
 */
function pushCmdRaw(buf, bytes) {
  for (let i = 0; i < bytes.length; i++) buf.push(bytes[i]);
}

/**
 * Append a text string as Latin-1 bytes followed by a line-feed.
 *
 * @param {number[]} buf
 * @param {string} text
 */
function pushLine(buf, text) {
  for (const b of latin1Bytes(text)) buf.push(b);
  buf.push(LF);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build a complete ESC/POS receipt byte sequence matching `printInvoice.js`.
 *
 * @param {Object} sale
 * @param {string}  sale.invoice_number
 * @param {string}  [sale.customer_name]
 * @param {string}  [sale.created_at]   — ISO timestamp (server-assigned)
 * @param {string}  [sale.date]         — ISO timestamp (offline-queued)
 * @param {string}  [sale.paid_at]
 * @param {Array}   sale.items
 *
 * @param {Object}  [shop]
 * @param {string}  [shop.name]
 * @param {string}  [shop.address_line]
 * @param {string}  [shop.contact_number]
 * @param {number|string} [shop.receipt_paper_width_mm]
 * @param {string}  [shop.receipt_footer]
 *
 * @param {Object}  [options]
 * @param {Uint8Array|number[]} [options.logoBytes] Pre-encoded GS v 0 raster logo
 *
 * @returns {Uint8Array}
 */
export function buildEscPos(sale, shop, { logoBytes = null } = {}) {
  const cols = deriveCols(shop?.receipt_paper_width_mm);
  const buf = [];

  // ── Initialize printer ─────────────────────────────────────────────────
  pushCmdRaw(buf, INIT);

  // ── Optional shop header (centered, bold shop name — matches HTML <h2>) ─
  const hasLogo = logoBytes && logoBytes.length > 0;
  const hasHeader =
    shop != null &&
    (hasLogo || shop.name || shop.address_line || shop.contact_number);

  if (hasHeader) {
    pushCmdRaw(buf, ALIGN_CENTER);

    if (hasLogo) {
      pushCmdRaw(buf, logoBytes);
      buf.push(LF);
    }

    if (shop.name) {
      pushCmdRaw(buf, BOLD_ON);
      for (const line of wordWrap(shop.name, cols)) {
        pushLine(buf, line);
      }
      pushCmdRaw(buf, BOLD_OFF);
    }
    if (shop.address_line) {
      for (const line of wordWrap(shop.address_line, cols)) {
        pushLine(buf, line);
      }
    }
    if (shop.contact_number) {
      for (const line of wordWrap(shop.contact_number, cols)) {
        pushLine(buf, line);
      }
    }

    pushCmdRaw(buf, ALIGN_LEFT);
    buf.push(LF);
  }

  // ── Invoice number (normal weight, matches <p>Invoice #: ...</p>) ───────
  // If "Invoice #: <number>" fits on one line, print it together. Otherwise
  // print the label and the raw invoice number on consecutive lines so the
  // invoice number is never truncated (Property 1: round-trip identity).
  //
  // A standalone invoice number longer than `cols` is the ONE deliberate
  // exception to the line-width limit so Property 1 always holds even on very
  // narrow paper.
  const invoiceNumber = String(sale.invoice_number ?? '');
  const invoiceCombined = 'Invoice #: ' + invoiceNumber;
  if (invoiceCombined.length <= cols) {
    pushLine(buf, invoiceCombined);
  } else {
    pushLine(buf, truncate('Invoice #:', cols));
    if (invoiceNumber) {
      pushLine(buf, invoiceNumber);
    }
  }

  // ── Optional customer name ─────────────────────────────────────────────
  if (sale.customer_name) {
    buf.push(LF);
    for (const line of wordWrap('Customer: ' + sale.customer_name, cols)) {
      pushLine(buf, line);
    }
  }

  // ── Date ───────────────────────────────────────────────────────────────
  buf.push(LF);
  const printedDate = new Date(sale.created_at ?? sale.date).toLocaleString();
  for (const line of wordWrap('Date: ' + printedDate, cols)) {
    pushLine(buf, line);
  }

  // ── Paid date (closed sales only) ──────────────────────────────────────
  if (sale.paid_at) {
    buf.push(LF);
    const paidDate = new Date(sale.paid_at).toLocaleString();
    for (const line of wordWrap('Paid: ' + paidDate, cols)) {
      pushLine(buf, line);
    }
  }

  // ── Separator ──────────────────────────────────────────────────────────
  pushLine(buf, '-'.repeat(cols));

  // ── Line items (wrapped left column, right-aligned price) ──────────────
  const lines = displayLines(sale.items ?? []);
  for (const it of lines) {
    const itemName =
      it.type === 'service' ? (it.service_name ?? '') : (it.item_name ?? '');
    const qty = it.qty || 1;
    const lineTotal = (Number(it.price) * qty).toFixed(2);
    const leftText = `${itemName} x${qty}`.trim();

    for (const row of wrapLeftRight(leftText, lineTotal, cols)) {
      pushLine(buf, row);
    }

    // Legacy freebies nested under this service line
    if (Array.isArray(it.freebies)) {
      for (const f of it.freebies) {
        if (!Array.isArray(f.choices)) continue;
        for (const c of f.choices) {
          if (!c.item) continue;
          const freebieLeft = `+ ${c.item} x${c.qty ?? 1}`;
          for (const row of wrapLeftRight(freebieLeft, 'FREE', cols)) {
            pushLine(buf, row);
          }
        }
      }
    }
  }

  // ── Separator ──────────────────────────────────────────────────────────
  pushLine(buf, '-'.repeat(cols));

  // ── Total (bold, tightly sandwiched between dashed lines) ──────────────
  const total = (sale.items ?? []).reduce(
    (sum, it) => sum + Number(it.price) * (it.qty || 1),
    0,
  );

  pushCmdRaw(buf, BOLD_ON);
  pushLine(buf, leftRight('Total', total.toFixed(2), cols));
  pushCmdRaw(buf, BOLD_OFF);

  // ── Separator ──────────────────────────────────────────────────────────
  pushLine(buf, '-'.repeat(cols));

  // ── Footer & Non-official receipt disclaimer (centered) ────────────────
  buf.push(LF);
  pushCmdRaw(buf, ALIGN_CENTER);

  if (shop?.receipt_footer) {
    for (const line of wordWrap(shop.receipt_footer, cols)) {
      pushLine(buf, line);
    }
    buf.push(LF);
  }

  for (const line of wordWrap(RECEIPT_DISCLAIMER, cols)) {
    pushLine(buf, line);
  }

  pushCmdRaw(buf, ALIGN_LEFT);

  // ── Paper feed past tear bar, then full cut ────────────────────────────
  buf.push(LF, LF, LF);
  pushCmdRaw(buf, FEED_CUT);

  return new Uint8Array(buf);
}

// ---------------------------------------------------------------------------
// Chunk helper
// ---------------------------------------------------------------------------

/**
 * Split a Uint8Array into sequential slices of at most `chunkSize` bytes.
 *
 * Properties guaranteed:
 *   - Every slice has length ≤ chunkSize.
 *   - The slices are non-overlapping and cover the entire input (lossless partition).
 *   - Concatenating all slices in order reproduces the original array exactly.
 *   - An empty input produces an empty array of slices (not a single empty slice).
 *
 * @param {Uint8Array} bytes      - The byte array to split.
 * @param {number}     chunkSize  - Maximum bytes per slice; must be a positive integer.
 * @returns {Uint8Array[]}        - Ordered array of Uint8Array slices.
 */
export function chunkBytes(bytes, chunkSize) {
  if (chunkSize <= 0 || !Number.isFinite(chunkSize)) {
    throw new RangeError('chunkSize must be a positive finite number');
  }

  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(bytes.subarray(offset, offset + chunkSize));
  }
  return chunks;
}
