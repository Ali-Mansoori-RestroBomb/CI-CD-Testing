/**
 * The `classic` bill layout — the slip Jalaram's owner handed us to match.
 *
 * Every assertion below is a line off that printed reference, so a future edit
 * that drifts from it fails here rather than on the customer's copy.
 *
 * The `default` template is asserted alongside each one: this is a
 * customer-facing document on 50+ outlets, and none of them asked for a redesign.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { escPosOrderBody } from './printer.service.js';

const REST = {
  name: 'HOTEL JALARAM KATHIYAWADI',
  address: 'HALOLI NH48,MUMBAI AHMEDABAD',
  addressLine2: ',HAIGHWAY, NR,MANOR',
  city: 'PALGHAR',
  pincode: '401404.',
  gstin: '27AMOPG6529L1ZH',
  fssai: '11524023000177',
  settings: { gstRatePercent: 5, paperWidth: 80, printerType: 'agent', timezone: 'Asia/Kolkata' },
};
const withTemplate = (t) => ({ ...REST, settings: { ...REST.settings, billLayout: { template: t } } });

const ORDER = {
  _id: 'x', orderNumber: 'ORD-0258', tokenNumber: 258, tableNumber: 30,
  orderType: 'dine_in', status: 'served', billedByName: 'AK',
  createdAt: new Date('2026-08-16T15:54:00Z'), subtotal: 1035,
  items: [
    { name: 'Veg Kolhapuri', price: 320, quantity: 1 },
    { name: 'Veg Manchurian Dry', price: 250, quantity: 1 },
    { name: 'Schezwan Fried Rice', price: 290, quantity: 1 },
    { name: 'Deshee Ghee Jalebi 250gm', price: 175, quantity: 1 },
  ],
};

/** Raw bytes, escapes and all. */
const raw = (tpl, order = ORDER) => escPosOrderBody(order, withTemplate(tpl), {}).toString('latin1');
/**
 * The slip as a human reads it. ESC/POS mode toggles (bold, double-height,
 * alignment) sit BETWEEN characters, so a layout assertion has to see through
 * them — otherwise bolding one column silently breaks an unrelated test.
 */
const strip = (t) => t.replace(/\x1b[@!aE][\x00-\x08]?/g, '').replace(/\x1d[Vv][\x00-\xff]/g, '');
const slip = (tpl, order = ORDER) => strip(raw(tpl, order));

describe('bill template — classic', () => {
  test('prints the GSTIN under the phone number, in the header', () => {
    const t = slip('classic');
    assert.match(t, /GST NO : 27AMOPG6529L1ZH/);
  });

  // Jalaram's own printed slip (2026-09-22, bill 82) put the FSSAI line at the
  // BOTTOM, above "Thank You! Visit Again!" — not under the GSTIN in the header,
  // which is where it used to print. Pinned against that reference photo.
  test('prints the FSSAI licence at the bottom, above the footer — not under the GSTIN', () => {
    const t = slip('classic');
    const gstinIdx = t.indexOf('GST NO :');
    const fssaiIdx = t.indexOf('FSSAI Lic No.');
    const grandTotalIdx = t.indexOf('Grand Total');
    const footerIdx = t.indexOf('Thank You');
    assert.notEqual(fssaiIdx, -1);
    assert.match(t, /FSSAI Lic No\. 11524023000177/);
    assert.ok(fssaiIdx > gstinIdx + 'GST NO :'.length, 'FSSAI must not sit right under the GSTIN any more');
    assert.ok(fssaiIdx > grandTotalIdx, 'FSSAI must come after the Grand Total');
    assert.ok(fssaiIdx < footerIdx, 'FSSAI must come before "Thank You"');
  });

  test('FSSAI is omitted entirely when the outlet has not supplied one', () => {
    const noFssai = { ...withTemplate('classic'), fssai: undefined };
    const t = escPosOrderBody(ORDER, noFssai, {}).toString('latin1');
    assert.doesNotMatch(t, /FSSAI/);
  });

  test('two-column meta: Date/Cashier left, Dine In/Bill No. right', () => {
    const t = slip('classic');
    assert.match(t, /Date: 16\/08\/26\s+Dine In: 30/);
    assert.match(t, /Cashier: AK\s+Bill No\.: 258/);
  });

  test('"Dine In", not "DINE IN" — the reference is title case here', () => {
    assert.match(slip('classic'), /Dine In: 30/);
  });

  test('Name: prints even with no customer, leaving a line to write on', () => {
    assert.match(slip('classic'), /Name:/);
  });

  test('amounts are bare — no Rs. prefix in the item or tax columns', () => {
    const t = slip('classic');
    assert.match(t, /Sub Total 1035\.00/);
    assert.doesNotMatch(t, /Rs\.1035\.00/);
    assert.doesNotMatch(t, /Rs\.25\.88/);
  });

  test('tax heads read CGST@2.5 / SGST@2.5', () => {
    const t = slip('classic');
    assert.match(t, /CGST@2\.5 2\.5%\s+25\.88/);
    assert.match(t, /SGST@2\.5 2\.5%\s+25\.88/);
  });

  test('round off carries its sign', () => {
    assert.match(slip('classic'), /Round off\s+\+0\.25/);
  });

  test('grand total is title case with a spaced currency', () => {
    // "Rs. 1087.00", not a rupee glyph: bufLine replaces every non-ASCII byte
    // with '?', so the symbol on the reference slip cannot be reproduced here.
    const t = slip('classic');
    assert.match(t, /Grand Total\s+Rs\. 1087\.00/);
    assert.doesNotMatch(t, /GRAND TOTAL/);
  });

  test('footer matches the reference wording', () => {
    assert.match(slip('classic'), /Thank You! Visit Again!/);
  });

  test('the seat label is BOLD, and the date beside it is not', () => {
    const t = raw('classic');
    // ESC E 1 turns bold on. It must open immediately before "Dine In", so the
    // date on the same row stays plain — that is how the reference reads.
    assert.match(t, /\x1bE\x01Dine In: 43|\x1bE\x01Dine In: 30/);
    assert.doesNotMatch(t, /\x1bE\x01Date:/);
  });
});

describe('bill template — default is untouched', () => {
  test('keeps the Rs.-prefixed amounts', () => {
    const t = slip('default');
    assert.match(t, /Sub Total Rs\.1035\.00/);
    assert.match(t, /GRAND TOTAL\s+Rs\.1087\.00/);
  });

  test('keeps the stacked BILL NO / TABLE NO / DATE block', () => {
    const t = slip('default');
    assert.match(t, /BILL NO: ORD-0258 \/ Token: 258/);
    assert.match(t, /TABLE NO: 30/);
    assert.match(t, /DATE: 16-08-26/);
  });

  test('keeps plain CGST/SGST labels and its own footer', () => {
    const t = slip('default');
    assert.match(t, /CGST 2\.5%/);
    assert.doesNotMatch(t, /CGST@/);
    assert.match(t, /Thank You Visit Us Again!!!/);
  });

  test('omits Name: when there is no customer, as before', () => {
    assert.doesNotMatch(slip('default'), /Name:/);
  });

  test('an outlet with no billLayout at all still gets the default', () => {
    const t = escPosOrderBody(ORDER, REST, {}).toString('latin1');
    assert.match(t, /GRAND TOTAL\s+Rs\.1087\.00/);
  });

  test('FSSAI prints on default too — it is a legal line, not a style choice', () => {
    assert.match(slip('default'), /FSSAI Lic No\. 11524023000177/);
  });
});
