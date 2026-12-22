// utils/invoiceNumber.js
// Allocation of `INV-NNNNNNN` (7-digit padded) invoice numbers, per shop.
//
// This used to live in the browser: both sales pages derived the next number from
// MAX(existing) over the lists they had fetched. That put the client in charge of a
// value the database has a UNIQUE constraint on, so two cashiers checking out at once
// collided, and the offline page — which only ever sees its own queue — collided with
// essentially every sale on the server.
//
// From ticket 04 the series is per shop, and the prefix is a column on `shops` rather
// than a constant, so every function here takes the prefix it should work in. The
// constant survives only as the default, which is what keeps the existing callers and
// the frontend's copy of these helpers compatible.

export const INVOICE_PREFIX = "INV-";
export const INVOICE_PAD = 7;
/** Largest value Postgres INT (`invoice_seq`) can store. */
export const MAX_INVOICE_SEQ = 2_147_483_647;

/** 87 -> "INV-0000087". Past 9999999 the number simply gets longer rather than wrapping. */
export const formatInvoiceNumber = (seq, prefix = INVOICE_PREFIX) =>
  `${prefix}${String(seq).padStart(INVOICE_PAD, "0")}`;

/**
 * "INV-0087" -> 87, given prefix "INV-". Anything else -> null.
 *
 * Anything else is null, not NaN: the offline page lets the number be typed by hand,
 * and the old `parseInt(inv.replace("INV-", ""), 10)` turned "INV-abc" into NaN, which
 * then poisoned the Math.max it was feeding.
 *
 * Also returns null when the integer exceeds Postgres INT max (2,147,483,647), so a
 * mistyped huge number on the offline page stores `invoice_seq = NULL` instead of
 * throwing Postgres 22003 (integer out of range) on INSERT.
 *
 * Deliberately startsWith + a digit test rather than building a RegExp around the
 * prefix. The prefix is a shop-editable column, so interpolating it into a pattern
 * would let "INV." match "INVx" and would break outright on an unbalanced bracket —
 * a parse that silently stops matching is how a shop restarts its numbering at 1 and
 * collides with its own history.
 */
export const parseInvoiceSeq = (invoice, prefix = INVOICE_PREFIX) => {
  if (typeof invoice !== "string") return null;
  const trimmed = invoice.trim();
  if (!trimmed.startsWith(prefix)) return null;
  const digits = trimmed.slice(prefix.length);
  if (!/^\d+$/.test(digits)) return null;
  const seq = Number(digits);
  return seq <= MAX_INVOICE_SEQ ? seq : null;
};

/**
 * The shop's prefix and its next free sequence, in one round trip.
 *
 * Both sale tables have to be read. They carry separate UNIQUE(shop_id, invoice_number)
 * constraints with nothing spanning them, so counting only open sales would happily
 * hand out a number that a paid sale already owns — which inserts fine and then breaks
 * revertSale when that sale is reopened.
 *
 * GREATEST ignores NULL in Postgres, so a shop with sales in only one table — or with
 * hand-edited numbers that never parsed into invoice_seq — still yields the right
 * answer. COALESCE turns "no sales at all" into 0, so a brand new shop starts at 1.
 *
 * One query rather than two: this is the hottest write in the app, and it also
 * guarantees the prefix and the sequence come from the same snapshot of the shop row.
 *
 * Scans only active (non-deleted) rows (`deleted_at IS NULL`) in both tables so
 * soft-deleted invoice numbers are freed for reuse within the shop. Deleted rows
 * keep their original `invoice_number` in Trash for history, and restoring a
 * deleted sale allocates the shop's next free number via this function.
 *
 * @param {import("../config/db.js").sql} sql
 * @param {number} shopId
 * @returns {Promise<{ seq: number, invoice: string, prefix: string }>}
 */
export const allocateInvoice = async (sql, shopId) => {
  const rows = await sql`
    SELECT s.invoice_prefix,
           COALESCE(GREATEST(
             (SELECT MAX(invoice_seq) FROM open_sales   WHERE shop_id = s.id AND deleted_at IS NULL),
             (SELECT MAX(invoice_seq) FROM closed_sales WHERE shop_id = s.id AND deleted_at IS NULL)
           ), 0) + 1 AS next_seq
      FROM shops s
     WHERE s.id = ${shopId}
  `;

  // resolveShop has already checked the shop exists and is active, so an empty
  // result means the row was deleted between the two — a 500 is the honest answer.
  if (rows.length === 0) {
    throw new Error(`No shop ${shopId} to allocate an invoice number for`);
  }

  const prefix = rows[0].invoice_prefix ?? INVOICE_PREFIX;
  const seq = Number(rows[0].next_seq);
  return { seq, invoice: formatInvoiceNumber(seq, prefix), prefix };
};

/**
 * Whether `invoice` (or its parsed numeric `seq`, if any) is already spoken for
 * **within this shop** by an active (non-deleted) sale in either sale table.
 *
 * Checking `invoice_seq` alongside exact `invoice_number` prevents an offline sale
 * with different zero-padding (e.g. "INV-0008558" vs an existing "INV-8558") from
 * creating a second active row with the same sequence number.
 */
export const isInvoiceTaken = async (sql, shopId, invoice, seq = null) => {
  const rows =
    seq !== null
      ? await sql`
          SELECT 1 FROM open_sales
           WHERE shop_id = ${shopId} AND deleted_at IS NULL AND (invoice_number = ${invoice} OR invoice_seq = ${seq})
          UNION ALL
          SELECT 1 FROM closed_sales
           WHERE shop_id = ${shopId} AND deleted_at IS NULL AND (invoice_number = ${invoice} OR invoice_seq = ${seq})
          LIMIT 1
        `
      : await sql`
          SELECT 1 FROM open_sales   WHERE shop_id = ${shopId} AND deleted_at IS NULL AND invoice_number = ${invoice}
          UNION ALL
          SELECT 1 FROM closed_sales WHERE shop_id = ${shopId} AND deleted_at IS NULL AND invoice_number = ${invoice}
          LIMIT 1
        `;
  return rows.length > 0;
};
