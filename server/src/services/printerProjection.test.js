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

import { escPosOrderBody, PRINT_RESTAURANT_FIELDS } from './printer.service.js';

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
