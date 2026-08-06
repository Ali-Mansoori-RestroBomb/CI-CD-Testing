// Regression guard for the "UPI QR missing from the printed bill" bug.
//
// Root cause: every bill-print call site loaded the Restaurant with
// `.select('name settings')`. `escPosOrderBody` reads `paymentConfig.upiId`,
// `gstin`, `owner.phone`, `address`, `legalName` — none of which that projection
// returns. The QR/GSTIN/phone were therefore dropped SILENTLY: no error, no log,
// the bill just printed without them.
//
// These tests pin the projection to what the builders actually read, so adding a
// new field to the bill without widening the projection fails here rather than in
// production on a customer's receipt.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { escPosOrderBody, buildEscPosSessionInvoice, PRINT_RESTAURANT_FIELDS } from './printer.service.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/** GS ( k — the QR command prefix emitted by bufQr(). */
const QR_CMD = Buffer.from([0x1d, 0x28, 0x6b]);

const ORDER = {
  orderNumber: 'ORD-146',
  createdAt: new Date('2026-07-30T17:20:48Z'),
  orderType: 'dine_in',
  total: 200,
  subtotal: 190,
  items: [{ name: 'Chur Chur Naan', quantity: 1, price: 190 }],
};

/** A restaurant containing ONLY the fields PRINT_RESTAURANT_FIELDS selects. */
function restaurantFromProjection() {
  const doc = {
    name: 'Benne Podi',
    legalName: 'Benne Podi Foods LLP',
    address: 'Shop No. 4, new Link Road',
    addressLine2: 'Ram Nagar',
    city: 'Mumbai',
    state: 'Maharashtra',
    stateCode: '27',
    pincode: '400064',
    gstin: '27ABEFG2746C1ZN',
    logo: 'https://cdn.example.com/logo.png',
    owner: { phone: '8898634802' },
    paymentConfig: { upiId: 'bennepodi@okaxis', upiQrImageUrl: '' },
    settings: { gstRatePercent: 5, billLayout: { showUpiQr: true } },
  };
  // Only keep top-level keys the projection actually asks for — this is what
  // Mongoose would hand back.
  const roots = new Set(PRINT_RESTAURANT_FIELDS.split(/\s+/).map((f) => f.split('.')[0]));
  return Object.fromEntries(Object.entries(doc).filter(([k]) => roots.has(k)));
}

describe('PRINT_RESTAURANT_FIELDS covers everything the ESC/POS builders read', () => {
  test('includes every restaurant field referenced by the print services', () => {
    const sources = ['printer.service.js', 'kot.service.js']
      .map((f) => readFileSync(join(HERE, f), 'utf8'))
      .join('\n');

    const referenced = new Set();
    for (const m of sources.matchAll(/restaurant\??\.([A-Za-z_][A-Za-z0-9_]*)/g)) {
      referenced.add(m[1]);
    }
    // `_id`/`id` always come back from Mongoose; `toObject` is a document method.
    for (const skip of ['_id', 'id', 'toObject']) referenced.delete(skip);

    const selected = new Set(PRINT_RESTAURANT_FIELDS.split(/\s+/).map((f) => f.split('.')[0]));
    const missing = [...referenced].filter((f) => !selected.has(f)).sort();

    assert.deepEqual(
      missing,
      [],
      `These fields are read by the print builders but NOT selected by ` +
        `PRINT_RESTAURANT_FIELDS, so they would be silently undefined on a printed ` +
        `bill: ${missing.join(', ')}`
    );
  });
});

describe('a bill built from the projection is complete', () => {
  test('prints the UPI QR when the store has a upiId', () => {
    const buf = escPosOrderBody(ORDER, restaurantFromProjection());
    assert.ok(
      buf.includes(QR_CMD),
      'bill is missing the GS ( k QR command — paymentConfig.upiId did not survive the projection'
    );
  });

  test('prints the GSTIN and the phone number in the header', () => {
    const txt = escPosOrderBody(ORDER, restaurantFromProjection()).toString('utf8');
    assert.match(txt, /GST No\. 27ABEFG2746C1ZN/, 'GSTIN missing from the bill header');
    assert.match(txt, /Mob No: 8898634802/, 'owner phone missing from the bill header');
  });

  test('the OLD projection drops all three — proving this test would have caught the bug', () => {
    const starved = { name: 'Benne Podi', settings: { gstRatePercent: 5, billLayout: { showUpiQr: true } } };
    const buf = escPosOrderBody(ORDER, starved);
    assert.ok(!buf.includes(QR_CMD), 'sanity: the starved projection should NOT produce a QR');
    assert.doesNotMatch(buf.toString('utf8'), /GST No\./, 'sanity: starved projection has no GSTIN');
  });
});

// ── The SETTLED bill (buildEscPosSessionInvoice) ──────────────────────────────
//
// This is the bill a counter store actually gets, and it went through a DIFFERENT
// call site — buildInvoiceBuffer in table.controller.js — which hand-wrote its own
// projection instead of using the constant above. It listed settings.gstRatePercent
// and settings.printerType field by field, so `settings.billLayout`,
// `settings.paperWidth` and `paymentConfig` never arrived. A live store had all
// three configured and got none of them: the Receipt designer's business name and
// address were ignored, 32 columns printed on 80mm paper, and no UPI QR at all.
//
// The tests above only pinned the CONSTANT, which is why they stayed green.

/** Benne Podi's real configuration, as it sits in the database. */
const CONFIGURED_STORE = {
  name: 'Benne Podi',
  city: 'Malad',
  owner: { phone: '8898634802' },
  paymentConfig: { upiId: 'bennepodi@okaxis' },
  settings: {
    paperWidth: 80,
    gstRatePercent: 5,
    billLayout: {
      businessName: 'BENNEPODI',
      addressLine: 'Shop No. 4, new Link Road, Ram Nagar, Malad West, Mumbai - 400064',
      showUpiQr: true,
    },
  },
};

const INVOICE = {
  table: { tableNumber: '1' },
  orders: [{ orderNumber: 'ORD-0424', orderType: 'dine_in', items: [{ name: 'Hot Filter Kaapi', quantity: 1, price: 60 }] }],
  gstBreakdown: { taxableValue: 60, cgstPercent: 2.5, sgstPercent: 2.5, cgstAmount: 1.5, sgstAmount: 1.5, totalTax: 3, grandTotal: 63 },
  invoiceNumber: '000409',
  paymentInfo: { method: 'cash', amount: 63 },
};

/**
 * Drop every GS ( k block, payload included. The QR carries the `upi://pay?…` URI
 * as plain printable bytes, so leaving it in would count a ~60-character URI as a
 * printed line and make a 58mm bill look like a 80mm one.
 */
function stripQrBlocks(s) {
  let out = '';
  for (let i = 0; i < s.length;) {
    if (s.slice(i, i + 3) === '\x1d(k') {
      i += 5 + (s.charCodeAt(i + 3) | (s.charCodeAt(i + 4) << 8));   // pL pH, then that many bytes
      continue;
    }
    out += s[i++];
  }
  return out;
}

const invoiceText = (restaurant) =>
  stripQrBlocks(buildEscPosSessionInvoice({ ...INVOICE, restaurant }).toString('binary'))
    .replace(/\x1b[!aEM][\s\S]/g, '').replace(/\x1d[BvV][\s\S]/g, '');

/** Widest printable line — 32 means a 58mm layout, 48 means 80mm. */
const widestLine = (txt) => Math.max(
  ...txt.split('\n').map((l) => l.replace(/[^\x20-\x7e]/g, '').length)
);

describe('the settled bill honours what the owner configured', () => {
  test('uses the Receipt designer business name, not the account name', () => {
    const txt = invoiceText(CONFIGURED_STORE);
    assert.match(txt, /BENNEPODI/, 'billLayout.businessName was ignored');
  });

  test('uses the Receipt designer address line, not the bare city', () => {
    const txt = invoiceText(CONFIGURED_STORE);
    assert.match(txt, /Shop No\. 4, new Link Road/, 'billLayout.addressLine was ignored');
  });

  test('prints the UPI QR when the store has a upiId and the section is on', () => {
    const buf = buildEscPosSessionInvoice({ ...INVOICE, restaurant: CONFIGURED_STORE });
    assert.ok(buf.includes(QR_CMD), 'no GS ( k QR command — paymentConfig.upiId did not reach the builder');
  });

  test('lays out 48 columns for a store set to 80mm paper', () => {
    const wide = widestLine(invoiceText(CONFIGURED_STORE));
    assert.ok(wide > 34, `expected a ~48 column layout, got ${wide} — settings.paperWidth did not reach the builder`);
  });

  test('the date/order-type row is right-aligned to the paper, not to 32', () => {
    // This row passed no width to rowLine, so DINE IN sat a third of the way across
    // an 80mm bill while every other row reached the edge.
    const row = invoiceText(CONFIGURED_STORE).split('\n').find((l) => /DINE IN/.test(l));
    assert.ok(row, 'expected a DINE IN meta row');
    assert.equal(row.replace(/[^\x20-\x7e]/g, '').trimEnd().length, 48, `row stops short: "${row}"`);
  });

  test('still lays out 32 columns for a store on 58mm', () => {
    const narrow = { ...CONFIGURED_STORE, settings: { ...CONFIGURED_STORE.settings, paperWidth: 58 } };
    assert.ok(widestLine(invoiceText(narrow)) <= 32, '58mm stores must be unaffected');
  });

  test('the OLD hand-written projection loses all four — the bug as it shipped', () => {
    // Exactly what `.select('name legalName address … settings.gstRatePercent …')`
    // returned: no billLayout, no paperWidth, no paymentConfig.
    const starved = { name: 'Benne Podi', city: 'Malad', settings: { gstRatePercent: 5 } };
    const txt = invoiceText(starved);
    assert.doesNotMatch(txt, /BENNEPODI/, 'sanity: starved projection cannot know the designer name');
    assert.ok(widestLine(txt) <= 32, 'sanity: starved projection falls back to 32 columns');
    assert.ok(
      !buildEscPosSessionInvoice({ ...INVOICE, restaurant: starved }).includes(QR_CMD),
      'sanity: starved projection cannot print a QR'
    );
  });
});

describe('no print call site hand-writes its own restaurant projection', () => {
  // The constant being right is not enough — it has to actually be USED. This is
  // the check that was missing when the settled bill went its own way.
  const CALLERS = ['table.controller.js', 'payment.controller.js', 'order.controller.js', 'roomService.controller.js'];

  for (const file of CALLERS) {
    test(`${file} selects with PRINT_RESTAURANT_FIELDS`, () => {
      const src = readFileSync(join(HERE, '..', 'controllers', file), 'utf8');
      assert.ok(
        src.includes('PRINT_RESTAURANT_FIELDS'),
        `${file} feeds a restaurant to an ESC/POS builder but never imports the projection`
      );
      // A literal projection naming individual settings sub-paths is the exact
      // shape that silently starved the bill.
      const handRolled = src.match(/\.select\(\s*'[^']*settings\.printerType[^']*'/);
      assert.equal(
        handRolled,
        null,
        `${file} hand-writes a restaurant projection for a print path: ${handRolled?.[0]}`
      );
    });
  }
});
