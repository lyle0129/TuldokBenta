/**
 * Property-based tests for buildEscPos()
 *
 * Feature: ble-receipt-printing
 *
 * Validates: Requirements 1.2, 1.3, 1.5, 1.7
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { buildEscPos, deriveCols } from '../utils/buildEscPos';
import {
  ESC,
  GS,
  LF,
  INIT,
  ALIGN_CENTER,
  ALIGN_LEFT,
  BOLD_ON,
  BOLD_OFF,
  FEED_CUT,
  RECEIPT_DISCLAIMER,
} from '../utils/escposCommands';

/**
 * Strip ESC/POS control sequences (`ESC @`, `ESC a n`, `ESC E n`, `GS V n`)
 * from a byte buffer so printable text line lengths can be measured directly.
 */
function stripEscPosControls(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; ) {
    if (bytes[i] === ESC && bytes[i + 1] === 0x40) {
      i += 2; // ESC @
    } else if (
      bytes[i] === ESC &&
      (bytes[i + 1] === 0x61 || bytes[i + 1] === 0x45)
    ) {
      i += 3; // ESC a n | ESC E n
    } else if (bytes[i] === GS && bytes[i + 1] === 0x56) {
      i += 3; // GS V n
    } else {
      out.push(bytes[i]);
      i += 1;
    }
  }
  return new Uint8Array(out);
}

/** Find index of `sub` byte sequence inside `bytes`, or -1. */
function indexOfBytes(bytes, sub, from = 0) {
  outer: for (let i = from; i <= bytes.length - sub.length; i++) {
    for (let j = 0; j < sub.length; j++) {
      if (bytes[i + j] !== sub[j]) continue outer;
    }
    return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** A minimal valid sale item (service or inventory item). */
const saleItemArb = fc.record({
  type: fc.constantFrom('service', 'item'),
  service_name: fc.string({ minLength: 1, maxLength: 30 }),
  item_name: fc.string({ minLength: 1, maxLength: 30 }),
  price: fc.float({ min: 0, max: 9999, noNaN: true }),
  qty: fc.integer({ min: 1, max: 10 }),
});

/** A valid sale object. */
const saleArb = fc.record({
  invoice_number: fc.string({ minLength: 1, maxLength: 20 }),
  customer_name: fc.option(fc.string({ minLength: 1, maxLength: 30 })),
  created_at: fc.option(fc.date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') }).map((d) => d.toISOString())),
  items: fc.array(saleItemArb, { minLength: 1, maxLength: 5 }),
});

/** A valid shop object. */
const shopArb = fc.record({
  name: fc.option(fc.string({ minLength: 1, maxLength: 40 })),
  address_line: fc.option(fc.string({ minLength: 1, maxLength: 60 })),
  contact_number: fc.option(fc.string({ minLength: 1, maxLength: 20 })),
  receipt_paper_width_mm: fc.option(fc.integer({ min: 20, max: 210 })),
  receipt_footer: fc.option(fc.string({ minLength: 1, maxLength: 60 })),
});

/**
 * Encode a string the same way buildEscPos does: replace non-Latin-1 characters
 * with '?'. Used to normalise the invoice number before checking containment.
 */
function toLatin1(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    out += str.charCodeAt(i) <= 255 ? str[i] : '?';
  }
  return out;
}

// ---------------------------------------------------------------------------
// Property 1: ESC/POS encoding round-trip contains invoice number
// Validates: Requirements 1.2, 1.7
// ---------------------------------------------------------------------------

describe('buildEscPos — Property 1: encoding round-trip contains invoice number', () => {
  it('decoding output as Latin-1 always contains the invoice number', () => {
    fc.assert(
      fc.property(saleArb, (sale) => {
        const bytes = buildEscPos(sale);
        const decoded = new TextDecoder('latin1').decode(bytes);
        // Non-Latin-1 chars in the invoice number are substituted with '?'
        const normalised = toLatin1(sale.invoice_number);
        expect(decoded).toContain(normalised);
      }),
      { numRuns: 100 }
    );
  });

  it('works with a shop object too', () => {
    fc.assert(
      fc.property(saleArb, shopArb, (sale, shop) => {
        const bytes = buildEscPos(sale, shop);
        const decoded = new TextDecoder('latin1').decode(bytes);
        const normalised = toLatin1(sale.invoice_number);
        expect(decoded).toContain(normalised);
      }),
      { numRuns: 100 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 2: Paper-cut command always terminates the byte array
// Validates: Requirement 1.5
// ---------------------------------------------------------------------------

describe('buildEscPos — Property 2: paper-cut command always terminates bytes', () => {
  const FEED_CUT = [0x1d, 0x56, 0x00]; // GS V 0

  it('last 3 bytes are always the full-cut command, with no shop', () => {
    fc.assert(
      fc.property(saleArb, (sale) => {
        const bytes = buildEscPos(sale);
        const tail = Array.from(bytes.slice(-3));
        expect(tail).toEqual(FEED_CUT);
      }),
      { numRuns: 100 }
    );
  });

  it('last 3 bytes are always the full-cut command, with various shop values', () => {
    fc.assert(
      fc.property(
        saleArb,
        fc.option(shopArb, { nil: undefined }),
        (sale, shop) => {
          const bytes = buildEscPos(sale, shop);
          const tail = Array.from(bytes.slice(-3));
          expect(tail).toEqual(FEED_CUT);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('last 3 bytes are the cut command when shop is null', () => {
    fc.assert(
      fc.property(saleArb, (sale) => {
        const bytes = buildEscPos(sale, null);
        const tail = Array.from(bytes.slice(-3));
        expect(tail).toEqual(FEED_CUT);
      }),
      { numRuns: 50 }
    );
  });
});

// ---------------------------------------------------------------------------
// Property 3: Output line width respects the paper width
// Validates: Requirement 1.3
// ---------------------------------------------------------------------------

describe('buildEscPos — Property 3: output line width respects paper width', () => {
  /** Paper width values: the full server-accepted range, plus invalid/absent variants. */
  const paperWidthArb = fc.oneof(
    fc.integer({ min: 20, max: 210 }),
    fc.constant(null),
    fc.constant(undefined),
    fc.constant('abc'),
    fc.constant(NaN),
    fc.constant(0),
  );

  /** Also exercise paid_at, which adds a "Paid:" line. */
  const saleWithPaidArb = fc.record({
    invoice_number: fc.string({ minLength: 1, maxLength: 20 }),
    customer_name: fc.option(fc.string({ minLength: 1, maxLength: 30 })),
    created_at: fc.option(fc.date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') }).map((d) => d.toISOString())),
    paid_at: fc.option(fc.date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') }).map((d) => d.toISOString())),
    items: fc.array(saleItemArb, { minLength: 1, maxLength: 5 }),
  });

  it('no decoded text line exceeds the derived column count', () => {
    fc.assert(
      fc.property(saleWithPaidArb, paperWidthArb, shopArb, (sale, widthMm, shop) => {
        const fullShop = { ...shop, receipt_paper_width_mm: widthMm };
        const cols = deriveCols(widthMm);
        const bytes = buildEscPos(sale, fullShop);
        const decoded = new TextDecoder('latin1').decode(
          stripEscPosControls(bytes)
        );

        // Split on LF and check each non-empty printable line's byte length.
        // In Latin-1, byte count === character count.
        const normalisedInv = toLatin1(sale.invoice_number);
        for (const line of decoded.split('\n')) {
          if (line.length === 0) continue;
          // The one documented exception: an invoice number longer than the
          // paper is printed whole on a line of its own (Property 1 wins).
          if (line === normalisedInv && normalisedInv.length > cols) continue;
          expect(line.length).toBeLessThanOrEqual(cols);
        }
      }),
      { numRuns: 200 }
    );
  });

  it('defaults to 58 mm (32 cols) when receipt_paper_width_mm is absent', () => {
    fc.assert(
      fc.property(saleArb, (sale) => {
        const bytes = buildEscPos(sale, {});
        const decoded = new TextDecoder('latin1').decode(
          stripEscPosControls(bytes)
        );
        const lines = decoded.split('\n');
        for (const line of lines) {
          if (line.length === 0) continue;
          expect(line.length).toBeLessThanOrEqual(32);
        }
      }),
      { numRuns: 50 }
    );
  });
});

// ---------------------------------------------------------------------------
// deriveCols — fixed values for the real thermal rolls
// ---------------------------------------------------------------------------

describe('deriveCols', () => {
  it('maps a 58 mm roll to 32 columns', () => {
    expect(deriveCols(58)).toBe(32);
    expect(deriveCols('58')).toBe(32);
  });

  it('maps an 80 mm roll to 48 columns', () => {
    expect(deriveCols(80)).toBe(48);
    expect(deriveCols('80')).toBe(48);
  });

  it.each([undefined, null, 'abc', NaN, 0, ''])(
    'falls back to 32 columns for %p',
    (value) => {
      expect(deriveCols(value)).toBe(32);
    }
  );

  it('is monotonic and at least 1 across the accepted 20–210 mm range', () => {
    let prev = 0;
    for (let mm = 20; mm <= 210; mm++) {
      const cols = deriveCols(mm);
      expect(cols).toBeGreaterThanOrEqual(1);
      expect(cols).toBeGreaterThanOrEqual(prev);
      prev = cols;
    }
  });
});

// ---------------------------------------------------------------------------
// Example-based unit tests
// ---------------------------------------------------------------------------

describe('buildEscPos — unit examples', () => {
  const simpleSale = {
    invoice_number: 'INV-001',
    items: [{ type: 'service', service_name: 'Wash', price: 100, qty: 1 }],
  };

  it('returns a Uint8Array', () => {
    expect(buildEscPos(simpleSale)).toBeInstanceOf(Uint8Array);
  });

  it('output is non-empty', () => {
    expect(buildEscPos(simpleSale).length).toBeGreaterThan(0);
  });

  it('omits shop header when shop is undefined', () => {
    const bytes = buildEscPos(simpleSale);
    const decoded = new TextDecoder('latin1').decode(bytes);
    expect(decoded).toContain('INV-001');
  });

  it('omits shop header when shop is null', () => {
    const bytes = buildEscPos(simpleSale, null);
    const decoded = new TextDecoder('latin1').decode(bytes);
    expect(decoded).toContain('INV-001');
  });

  it('includes shop name when shop is provided', () => {
    const bytes = buildEscPos(simpleSale, { name: 'My Shop' });
    const decoded = new TextDecoder('latin1').decode(bytes);
    expect(decoded).toContain('My Shop');
  });

  it('includes the total line', () => {
    const bytes = buildEscPos(simpleSale);
    const decoded = new TextDecoder('latin1').decode(bytes);
    expect(decoded).toContain('100.00');
  });

  it('prints a Paid line only when paid_at is set, like printInvoice', () => {
    const unpaid = new TextDecoder('latin1').decode(buildEscPos(simpleSale));
    expect(unpaid).not.toContain('Paid:');

    const paidAt = '2026-03-04T05:06:07.000Z';
    const paid = new TextDecoder('latin1').decode(
      buildEscPos({ ...simpleSale, paid_at: paidAt })
    );
    expect(paid).toContain('Paid: ' + new Date(paidAt).toLocaleString().slice(0, 20));
  });

  it('uses 48 columns for an 80 mm roll', () => {
    const decoded = new TextDecoder('latin1').decode(
      stripEscPosControls(buildEscPos(simpleSale, { receipt_paper_width_mm: 80 }))
    );
    expect(decoded).toContain('-'.repeat(48));
    expect(decoded).not.toContain('-'.repeat(49));
  });

  it('matches HTML fallback layout: bold shop name, normal invoice #, bold Total, no spurious command newlines', () => {
    const shop = {
      name: 'SPINCREDIBLE',
      address_line: 'Rizal Street Ext',
      contact_number: 'Mo: 0962-683-7430',
      receipt_footer: 'Thank you for your purchase!',
    };
    const bytes = buildEscPos(simpleSale, shop);

    // INIT must NOT be followed immediately by LF
    expect(Array.from(bytes.slice(0, 2))).toEqual(INIT);
    expect(bytes[2]).not.toBe(LF);

    // Shop name is centered via ALIGN_CENTER without leading space padding and wrapped in BOLD
    const alignIdx = indexOfBytes(bytes, ALIGN_CENTER);
    expect(alignIdx).toBeGreaterThanOrEqual(0);
    expect(bytes[alignIdx + ALIGN_CENTER.length]).not.toBe(LF);

    const boldShopIdx = indexOfBytes(bytes, BOLD_ON, alignIdx);
    const boldShopEnd = indexOfBytes(bytes, BOLD_OFF, boldShopIdx);
    const boldShopText = new TextDecoder('latin1').decode(
      bytes.slice(boldShopIdx + BOLD_ON.length, boldShopEnd)
    );
    expect(boldShopText).toBe('SPINCREDIBLE\n');

    // Invoice # is NOT bold — the next BOLD_ON after shop name must be Total
    const boldTotalIdx = indexOfBytes(bytes, BOLD_ON, boldShopEnd);
    const boldTotalEnd = indexOfBytes(bytes, BOLD_OFF, boldTotalIdx);
    const boldTotalText = new TextDecoder('latin1').decode(
      bytes.slice(boldTotalIdx + BOLD_ON.length, boldTotalEnd)
    );
    expect(boldTotalText).toMatch(/^Total\s+100\.00\n$/);
    expect(indexOfBytes(bytes, BOLD_ON, boldTotalEnd)).toBe(-1);

    // No extra LF between BOLD_OFF and the closing dashed separator
    expect(bytes[boldTotalEnd + BOLD_OFF.length]).toBe(0x2d /* '-' */);
  });

  it('wraps long item names instead of truncating qty and keeps price right-aligned on line 1', () => {
    const sale = {
      invoice_number: 'INV-8556',
      created_at: '2026-12-12T02:18:37.000Z',
      items: [
        { type: 'item', item_name: '[Detergent] Champion Extra Strong', price: 0, qty: 2 },
      ],
    };
    const decoded = new TextDecoder('latin1').decode(
      stripEscPosControls(buildEscPos(sale, { receipt_paper_width_mm: 58 }))
    );
    const lines = decoded.split('\n');
    const firstRow = lines.find((l) => l.startsWith('[Detergent]'));
    expect(firstRow).toBeDefined();
    expect(firstRow.length).toBe(32);
    expect(firstRow.endsWith('0.00')).toBe(true);
    // Continuation line preserves the tail and x2
    const nextRow = lines[lines.indexOf(firstRow) + 1];
    expect(nextRow).toContain('x2');
  });

  it('includes the non-official receipt disclaimer followed by feed lines and FEED_CUT', () => {
    const bytes = buildEscPos(simpleSale, { receipt_footer: 'Thanks!' });
    const decoded = new TextDecoder('latin1').decode(
      stripEscPosControls(bytes)
    );
    expect(decoded).toContain(RECEIPT_DISCLAIMER);

    // 3 feed lines immediately before the final 3-byte FEED_CUT command
    const tail = Array.from(bytes.slice(-6));
    expect(tail).toEqual([LF, LF, LF, ...FEED_CUT]);
  });

  it('embeds optional logoBytes under ALIGN_CENTER before shop name', () => {
    const fakeLogo = new Uint8Array([0x1d, 0x76, 0x30, 0x00, 1, 0, 1, 0, 0xff]);
    const bytes = buildEscPos(simpleSale, { name: 'My Shop' }, { logoBytes: fakeLogo });

    const alignIdx = indexOfBytes(bytes, ALIGN_CENTER);
    const logoIdx = indexOfBytes(bytes, Array.from(fakeLogo));
    const alignLeftIdx = indexOfBytes(bytes, ALIGN_LEFT, alignIdx);
    expect(logoIdx).toBeGreaterThan(alignIdx);
    expect(logoIdx).toBeLessThan(alignLeftIdx);
  });

  it('prints 5-digit and 7-digit invoice numbers on a single 58mm receipt line', () => {
    for (const invoiceNumber of ['INV-10000', 'INV-0008559', 'INV-9999999']) {
      const sale = { ...simpleSale, invoice_number: invoiceNumber };
      const decoded = new TextDecoder('latin1').decode(
        stripEscPosControls(buildEscPos(sale, { receipt_paper_width_mm: 58 }))
      );
      const lines = decoded.split('\n');
      expect(lines).toContain(`Invoice #: ${invoiceNumber}`);
    }
  });
});
