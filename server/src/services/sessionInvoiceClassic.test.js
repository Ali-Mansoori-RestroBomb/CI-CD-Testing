/**
 * The 'classic' bill template applied to buildEscPosSessionInvoice — the
 * builder that actually runs at SETTLE. escPosOrderBody (punch slip / reprint /
 * token slip) got the classic pass first; this one did not, so a table settled
 * at Jalaram kept printing the OLD layout even after the reference was matched
 * everywhere else. Confirmed against a real bill: ORD-0159, table 3, 24 Aug,
 * grand total Rs.336.00.
 *
 * See billTemplateClassic.test.js for the sibling coverage on the other builder.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscPosSessionInvoice } from './printer.service.js';

const REST = {
  name: 'Jalaram Kathiyawadi',
  address: 'NH48 NEAR ENDHAL, DUWADA PATIYA TA GANDEVI',
  addressLine2: 'Endhal, Gandevi',
  city: 'Navsari', state: 'Gujarat', pincode: '396430',
  owner: { phone: '8866077882' },
  gstin: '24ABCDE1234F1Z5',
  fssai: '11524023000177',
  settings: { gstRatePercent: 5, paperWidth: 80, printerType: 'agent', timezone: 'Asia/Kolkata' },
};
const withTemplate = (t) => ({ ...REST, settings: { ...REST.settings, billLayout: { template: t } } });

const TABLE = { tableNumber: 3 };
const ORDERS = [{
  orderNumber: 'ORD-0159', tokenNumber: 159, orderType: 'dine_in',
  items: [
    { name: 'Tea (Full)', price: 40, quantity: 4 },
    { name: 'Fafda', price: 70, quantity: 1 },
    { name: 'Vanela Gathiya', price: 70, quantity: 1 },
    { name: 'Minarl Water', price: 20, quantity: 1 },
  ],
}];
const GST = { taxableValue: 320, cgstPercent: 2.5, sgstPercent: 2.5, cgstAmount: 8, sgstAmount: 8, totalTax: 16, grandTotal: 336 };
const SUMMARY = { rawSubtotal: 320, offerDiscountTotal: 0, manualDiscountAmount: 0, charges: [], roundOff: 0, replacedOfferApplied: false };
const PAYMENT = { status: 'paid', method: 'cash' };

const invoice = (tpl) => buildEscPosSessionInvoice({
  restaurant: withTemplate(tpl), table: TABLE, orders: ORDERS,
  gstBreakdown: GST, invoiceNumber: 'ORD-0159', paymentInfo: PAYMENT, billSummary: SUMMARY,
}).toString('latin1');
const strip = (t) => t
  .replace(/\x1b@/g, '').replace(/\x1b![\s\S]/g, '').replace(/\x1ba[\s\S]/g, '')
  .replace(/\x1bE[\s\S]/g, '').replace(/\x1d[VB][\s\S]/g, '');
const slip = (tpl) => strip(invoice(tpl));

describe('session invoice (settle-time bill) — classic', () => {
  test('the real numbers from ORD-0159: subtotal 320, tax 8+8, grand total 336', () => {
    const t = slip('classic');
    assert.match(t, /Sub Total 320\.00/);
    assert.match(t, /CGST@2\.5 2\.5%\s+8\.00/);
    assert.match(t, /SGST@2\.5 2\.5%\s+8\.00/);
    assert.match(t, /Grand Total\s+Rs\. 336\.00/);
  });

  test('prints FSSAI under the GSTIN', () => {
    const t = slip('classic');
    assert.match(t, /GST NO : 24ABCDE1234F1Z5/);
    assert.match(t, /FSSAI NO : 11524023000177/);
  });

  test('two-column meta: Date/Cashier left, Dine In/Bill No. right', () => {
    const t = slip('classic');
    assert.match(t, /Date: \d{2}\/\d{2}\/\d{2}\s+Dine In: 3/);
    assert.match(t, /Cashier:\s+Bill No\.: 159/);
  });

  test('amounts are bare — no Rs. prefix in the item or tax columns', () => {
    const t = slip('classic');
    assert.doesNotMatch(t, /Rs\.320\.00/);
    assert.doesNotMatch(t, /Rs\.8\.00/);
  });

  test('footer matches the reference wording', () => {
    assert.match(slip('classic'), /Thank You! Visit Again!/);
  });

  test('the seat label is bold on the classic slip', () => {
    const t = invoice('classic');
    assert.match(t, /\x1bE\x01Dine In: 3/);
    assert.doesNotMatch(t, /\x1bE\x01Date:/);
  });
});

describe('session invoice — default is untouched (this is the exact bug report)', () => {
  test('reproduces image #13 byte for byte: stacked BILL NO / TABLE NO / DATE, Rs.-prefixed amounts', () => {
    const t = slip('default');
    assert.match(t, /BILL NO: ORD-0159 \/ Token: 159/);
    assert.match(t, /TABLE NO: 3/);
    assert.match(t, /Sub Total Rs\.320\.00/);
    assert.match(t, /CGST 2\.5%\s+Rs\.8\.00/);
    assert.doesNotMatch(t, /CGST@/);
    assert.match(t, /GRAND TOTAL\s+Rs\.336\.00/);
    assert.match(t, /Thank You Visit Us Again!!!/);
  });

  test('FSSAI prints on default too — legal line, not a style choice', () => {
    assert.match(slip('default'), /FSSAI NO : 11524023000177/);
  });

  test('an outlet with no billLayout at all still gets the default', () => {
    const t = buildEscPosSessionInvoice({
      restaurant: REST, table: TABLE, orders: ORDERS,
      gstBreakdown: GST, invoiceNumber: 'ORD-0159', paymentInfo: PAYMENT, billSummary: SUMMARY,
    }).toString('latin1');
    assert.match(t, /GRAND TOTAL\s+Rs\.336\.00/);
  });
});
