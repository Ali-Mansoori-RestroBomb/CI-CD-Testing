/**
 * printableVariant — a SIZE the customer chose prints beside the dish; the
 * seating zone never does.
 *
 * La Tinns, 2026-11-13: every line on every bill and KOT read "(AC)". That is a
 * pricing zone derived from the table, not something anyone ordered, and their
 * menu had no AC pricing left at all.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { printableVariant } from './printer.service.js';

describe('printableVariant', () => {
  test('drops the AC zone label', () => {
    assert.equal(printableVariant({ variantKey: 'ac', variantLabel: 'AC' }), '');
  });

  test('drops the non-AC zone label', () => {
    assert.equal(printableVariant({ variantKey: 'non_ac', variantLabel: 'Non-AC' }), '');
  });

  test('keeps a real size', () => {
    assert.equal(printableVariant({ variantKey: 'large', variantLabel: 'Large' }), 'Large');
    assert.equal(printableVariant({ variantKey: 'half', variantLabel: 'Half' }), 'Half');
  });

  test('a size LABELLED AC still prints — the key decides, not the text', () => {
    assert.equal(printableVariant({ variantKey: 'large', variantLabel: 'AC' }), 'AC');
  });

  test('a line with no variant prints nothing extra', () => {
    assert.equal(printableVariant({ name: 'Chai' }), '');
    assert.equal(printableVariant(null), '');
  });

  test('zone keys are matched whatever their case', () => {
    assert.equal(printableVariant({ variantKey: 'AC', variantLabel: 'AC' }), '');
    assert.equal(printableVariant({ variantKey: 'Non_AC', variantLabel: 'Non-AC' }), '');
  });
});

/**
 * The tests above all passed while every bill and KOT still printed "(AC)".
 *
 * printableVariant was defined and wired into two slips nobody was complaining
 * about (the token slip and the table-transfer slip) and NOT into the three
 * that print on every order: the bill body, the session invoice and the KOT.
 * Testing the helper alone could never catch that, so these drive the builders.
 */
import { escPosOrderBody, buildEscPosSessionInvoice } from './printer.service.js';
import { buildEscPosKOT } from './kot.service.js';

const render = (buf) => new TextDecoder('latin1').decode(buf);
const restaurant = { name: 'La Tinns', settings: { timezone: 'Asia/Kolkata', gstRatePercent: 5 } };

const orderWith = (items) => ({
  orderNumber: 'ORD-0081',
  items,
  createdAt: new Date('2026-11-13T15:19:41Z'),
  tableNumber: 7,
  orderType: 'dine_in',
});

describe('the zone label never reaches a printed slip', () => {
  test('the bill body drops it', () => {
    const out = render(escPosOrderBody(
      orderWith([{ name: 'Water', quantity: 1, price: 60, variantKey: 'ac', variantLabel: 'AC' }]),
      restaurant
    ));
    assert.match(out, /Water/);
    assert.doesNotMatch(out, /\(AC\)/);
  });

  test('the bill body keeps a real size', () => {
    const out = render(escPosOrderBody(
      orderWith([{ name: 'Cold Cafe', quantity: 1, price: 180, variantKey: 'large', variantLabel: 'Large' }]),
      restaurant
    ));
    assert.match(out, /\(Large\)/);
  });

  test('the KOT drops it', () => {
    const out = render(buildEscPosKOT(
      orderWith([{ name: 'Water', quantity: 1, variantKey: 'ac', variantLabel: 'AC' }]),
      restaurant
    ));
    assert.match(out, /Water/);
    // The cook does not plate differently for an air-conditioned table.
    assert.doesNotMatch(out, /\bAC\b/);
  });

  test('the KOT keeps a real size — that one changes what is cooked', () => {
    const out = render(buildEscPosKOT(
      orderWith([{ name: 'Pizza', quantity: 1, variantKey: 'half', variantLabel: 'Half' }]),
      restaurant
    ));
    assert.match(out, /Half/);
  });

  test('the session invoice drops it', () => {
    const out = render(buildEscPosSessionInvoice({
      restaurant,
      orders: [orderWith([{ name: 'Water', quantity: 1, price: 60, variantKey: 'ac', variantLabel: 'AC' }])],
      tableNumber: 7,
    }));
    assert.doesNotMatch(out, /\(AC\)/);
  });
});
