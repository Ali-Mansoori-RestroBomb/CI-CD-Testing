/**
 * One rule for "does this customer order print a bill", used by every path that
 * prints one.
 *
 * La Tinns, 2026-11-13: skipForAppOrders was ON and bills kept printing, because
 * their outlet holds app orders for approval — so the receipt came from the
 * APPROVE path, which had its own unconditional print and knew nothing about the
 * setting. Three call sites, one rule.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { shouldSkipAppBill, APP_INTAKES } from './intake.js';

const on = { settings: { billPrint: { skipForAppOrders: true } } };
const off = { settings: { billPrint: { skipForAppOrders: false } } };

describe('shouldSkipAppBill', () => {
  test('skips the bill for every app intake when the outlet asked', () => {
    for (const intake of ['self_qr', 'qr_dinein', 'online']) {
      assert.equal(shouldSkipAppBill({ intake }, on), true, intake);
    }
  });

  test('a KIOSK order still gets its bill — that customer is at the counter', () => {
    assert.equal(shouldSkipAppBill({ intake: 'kiosk' }, on), false);
  });

  test('a staff punch still gets its bill', () => {
    assert.equal(shouldSkipAppBill({ intake: 'pos' }, on), false);
  });

  test('an outlet that never asked is untouched', () => {
    assert.equal(shouldSkipAppBill({ intake: 'qr_dinein' }, off), false);
    assert.equal(shouldSkipAppBill({ intake: 'qr_dinein' }, {}), false);
    assert.equal(shouldSkipAppBill({ intake: 'qr_dinein' }, undefined), false);
  });

  test('only an explicit true counts, never a truthy value', () => {
    assert.equal(shouldSkipAppBill({ intake: 'qr_dinein' }, { settings: { billPrint: { skipForAppOrders: 'yes' } } }), false);
  });

  test('an order with no intake is treated as not-an-app-order', () => {
    // Legacy rows predate the field. Printing a bill nobody wanted is a nuisance;
    // withholding one is a customer standing at the counter with nothing.
    assert.equal(shouldSkipAppBill({}, on), false);
    assert.equal(shouldSkipAppBill(null, on), false);
  });

  test('the app intake list stays in step with the enum it draws from', async () => {
    const { ALLOWED_INTAKE } = await import('./intake.js');
    for (const i of APP_INTAKES) assert.ok(ALLOWED_INTAKE.includes(i), i);
  });
});
