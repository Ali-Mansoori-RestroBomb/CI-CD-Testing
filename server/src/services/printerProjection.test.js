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

import { escPosOrderBody, buildEscPosSessionInvoice, PRINT_RESTAURANT_FIELDS, PRINT_ORDER_FIELDS } from './printer.service.js';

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

describe('PRINT_ORDER_FIELDS covers everything the bill builders read off an order', () => {
  // Same failure mode as PRINT_RESTAURANT_FIELDS, on the Order side: a hand-rolled
  // `.select()` in buildInvoiceBuffer (table.controller.js) left `tokenNumber` out,
  // so the classic bill printed "Bill No.: ORD-0490" instead of the daily token —
  // silently, no error, exactly like the QR bug. This scans the same two files the
  // builders and the bill math live in, so a NEW field read tomorrow fails a test
  // instead of a customer's receipt.
  test('includes every order field referenced by printer.service.js and sessionBill.service.js', () => {
    const sources = ['printer.service.js', 'sessionBill.service.js']
      .map((f) => readFileSync(join(HERE, f), 'utf8'))
      .join('\n');

    const referenced = new Set();
    // Matches both `o.field` and `o?.field` — the restaurant-side scan above only
    // covers the bare-dot form, which is exactly how `o?.status` in
    // sessionBill.service.js was missed on a first pass while building this list.
    for (const m of sources.matchAll(/\b(?:o|order|first)\??\.([A-Za-z_][A-Za-z0-9_]*)/g)) {
      referenced.add(m[1]);
    }
    // `_id` always comes back from Mongoose; `toObject` is a document method;
    // `billedByName` is read defensively but is not yet a real field on Order
    // (Order does not persist who settled it — prints blank by design, not by
    // a dropped projection).
    for (const skip of ['_id', 'toObject', 'billedByName']) referenced.delete(skip);

    const selected = new Set(PRINT_ORDER_FIELDS.split(/\s+/));
    const missing = [...referenced].filter((f) => !selected.has(f)).sort();

    assert.deepEqual(
      missing,
      [],
      `These fields are read off an order by the bill builders but NOT selected by ` +
        `PRINT_ORDER_FIELDS, so they would be silently undefined on a printed ` +
        `bill: ${missing.join(', ')}`
    );
  });
});

describe('buildInvoiceBuffer selects with PRINT_ORDER_FIELDS, not its own list', () => {
  // The constant being right is not enough — the one call site that actually
  // builds the settled bill (settle, "print invoice", WebUSB invoice) has to use
  // it. This is the check that would have caught the bug as it shipped.
  //
  // Scoped to buildInvoiceBuffer's own function body specifically — table.controller.js
  // has OTHER, legitimately different order queries (e.g. getTableBill's live
  // preview endpoint, which never reaches an ESC/POS builder) that hand-roll their
  // own narrower projection on purpose. This must not flag those.
  test('buildInvoiceBuffer selects the order with PRINT_ORDER_FIELDS', () => {
    const src = readFileSync(join(HERE, '..', 'controllers', 'table.controller.js'), 'utf8');
    const start = src.indexOf('export async function buildInvoiceBuffer');
    assert.ok(start !== -1, 'buildInvoiceBuffer not found in table.controller.js');
    const nextExport = src.indexOf('\nexport ', start + 1);
    const body = src.slice(start, nextExport === -1 ? undefined : nextExport);

    assert.ok(body.includes('.select(PRINT_ORDER_FIELDS)'), 'buildInvoiceBuffer does not select with PRINT_ORDER_FIELDS');
    const handRolled = body.match(/\.select\(\s*'orderNumber[^']*'\s*\)/);
    assert.equal(
      handRolled,
      null,
      `buildInvoiceBuffer hand-writes its own order projection instead of using PRINT_ORDER_FIELDS: ${handRolled?.[0]}`,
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

describe('the projection cannot collide with a caller that adds its own paths', () => {
  // Mongoose rejects a projection holding both a parent and one of its subpaths
  // ("Path collision at flags") — it throws at query time, so the endpoint 500s.
  // PRINT_RESTAURANT_FIELDS listed `flags.kotStationRouting` while the punch path
  // appends its own ` flags`, and punching died on every store until this was
  // caught. Selecting whole top-level fields keeps any caller's additions safe.
  const paths = PRINT_RESTAURANT_FIELDS.split(/\s+/).filter(Boolean);

  test('no selected path is a parent of another', () => {
    const collisions = paths.filter((p) => paths.some((q) => q !== p && q.startsWith(`${p}.`)));
    assert.deepEqual(collisions, [], `these paths collide with a subpath in the same projection: ${collisions.join(', ')}`);
  });

  test('survives a caller appending fields it also needs', () => {
    // Exactly what order.controller.js does when it punches an order.
    const combined = `${PRINT_RESTAURANT_FIELDS} flags plan location segment`.split(/\s+/).filter(Boolean);
    const collisions = combined.filter((p) => combined.some((q) => q !== p && q.startsWith(`${p}.`)));
    assert.deepEqual(collisions, [], `the punch projection would throw at query time: ${collisions.join(', ')}`);
  });
});

describe('the item table fills 80mm paper', () => {
  // A stacked "name / 1 x 60.00 … Rs.60.00" pair leaves the right half of a 3 inch
  // roll blank. Wide paper gets the four columns a printed bill is expected to
  // have — ITEM, QTY, PRICE, AMOUNT — each right-aligned in its own column.
  const lines = (restaurant) => invoiceText(restaurant).split('\n').map((l) => l.replace(/[^\x20-\x7e]/g, ''));

  test('prints a four-column header on 80mm', () => {
    const header = lines(CONFIGURED_STORE).find((l) => /ITEM\s+QTY/.test(l));
    assert.ok(header, 'no ITEM/QTY/PRICE/AMOUNT header row');
    assert.match(header, /ITEM\s+QTY\s+PRICE\s+AMOUNT$/);
    assert.equal(header.length, 48, 'header must reach the paper edge');
  });

  test('puts each item on ONE row with the numbers in their columns', () => {
    const row = lines(CONFIGURED_STORE).find((l) => l.startsWith('Hot Filter Kaapi'));
    assert.ok(row, 'item row missing');
    assert.match(row, /Hot Filter Kaapi\s+1\s+60\.00\s+60\.00$/, `item row not columnised: "${row}"`);
    assert.equal(row.length, 48, 'item row must reach the paper edge');
  });

  test('the AMOUNT column lines up with the header', () => {
    const all = lines(CONFIGURED_STORE);
    const header = all.find((l) => /ITEM\s+QTY/.test(l));
    const row = all.find((l) => l.startsWith('Hot Filter Kaapi'));
    assert.equal(header.indexOf('AMOUNT') + 'AMOUNT'.length, row.length, 'AMOUNT column is not flush right');
  });

  test('a long dish name wraps without breaking the columns', () => {
    const long = { ...INVOICE, restaurant: CONFIGURED_STORE, orders: [{ orderNumber: 'ORD-1', orderType: 'dine_in', items: [{ name: 'Ghee Roast Masala Dosa with Extra Podi and Filter Coffee', quantity: 2, price: 180 }] }] };
    const rows = stripQrBlocks(buildEscPosSessionInvoice(long).toString('binary'))
      .replace(/\x1b[!aEM][\s\S]/g, '').replace(/\x1d[BvV][\s\S]/g, '')
      .split('\n').map((l) => l.replace(/[^\x20-\x7e]/g, ''));
    const firstRow = rows.find((l) => l.startsWith('Ghee Roast'));
    assert.match(firstRow, /\s2\s+180\.00\s+360\.00$/, 'numbers must stay on the first line of a wrapped name');
    assert.ok(rows.some((l) => /Coffee/.test(l) && !/180\.00/.test(l)), 'the rest of the name should continue on a bare line');
  });

  test('58mm keeps the stacked layout it already prints', () => {
    const narrow = { ...CONFIGURED_STORE, settings: { ...CONFIGURED_STORE.settings, paperWidth: 58 } };
    const all = lines(narrow);
    assert.ok(!all.some((l) => /ITEM\s+QTY\s+PRICE/.test(l)), '58mm has no room for four columns');
    assert.ok(all.some((l) => /1 x 60\.00\s+Rs\.60\.00/.test(l)), 'narrow paper must keep the two-line item form');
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
