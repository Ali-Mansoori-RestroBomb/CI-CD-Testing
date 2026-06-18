import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSessionBill,
  lineTotal,
  orderRawSubtotal,
  cappedOfferDiscountForOrder,
  sanitizeOrdersForCustomer,
  isItemVoided,
} from './sessionBill.service.js';

describe('sessionBill.service', () => {
  it('lineTotal excludes voided', () => {
    assert.equal(lineTotal({ quantity: 2, price: 100 }), 200);
    assert.equal(lineTotal({ quantity: 2, price: 100, billAdjustment: { voided: true } }), 0);
  });

  it('computeSessionBill: offer then manual then GST', () => {
    const session = {
      manualDiscount: { discountType: 'fixed', value: 50, amount: 50, replacedOffer: false },
    };
    const orders = [
      {
        items: [{ name: 'A', quantity: 1, price: 200 }],
        appliedOffer: { discountAmount: 30 },
      },
    ];
    const b = computeSessionBill(session, orders, 5);
    assert.equal(b.rawSubtotal, 200);
    assert.equal(b.offerDiscountTotal, 30);
    assert.equal(b.subtotalAfterOffers, 170);
    assert.equal(b.manualDiscountAmount, 50);
    assert.equal(b.taxableValue, 120);
    assert.ok(b.grandTotal > 120);
  });

  it('replacedOffer zeroes offer discounts', () => {
    const session = {
      manualDiscount: { discountType: 'percentage', value: 10, replacedOffer: true },
    };
    const orders = [
      { items: [{ name: 'A', quantity: 1, price: 100 }], appliedOffer: { discountAmount: 40 } },
    ];
    const b = computeSessionBill(session, orders, 0);
    assert.equal(b.offerDiscountTotal, 0);
    assert.equal(b.subtotalAfterOffers, 100);
    assert.equal(b.manualDiscountAmount, 10);
  });

  it('manual discount capped at subtotal after offers', () => {
    const session = { manualDiscount: { discountType: 'fixed', value: 9999 } };
    const orders = [{ items: [{ quantity: 1, price: 50 }] }];
    const b = computeSessionBill(session, orders, 0);
    assert.equal(b.manualDiscountAmount, 50);
    assert.equal(b.taxableValue, 0);
  });

  it('percentage manual discount rounds', () => {
    const session = { manualDiscount: { discountType: 'percentage', value: 33 } };
    const orders = [{ items: [{ quantity: 1, price: 100 }] }];
    const b = computeSessionBill(session, orders, 0);
    assert.equal(b.manualDiscountAmount, 33);
  });

  it('sanitizeOrdersForCustomer drops voided', () => {
    const orders = [
      {
        _id: 'o1',
        orderNumber: '1',
        items: [
          { name: 'X', quantity: 1, price: 10 },
          { name: 'Y', quantity: 1, price: 20, billAdjustment: { voided: true } },
        ],
      },
    ];
    const s = sanitizeOrdersForCustomer(orders);
    assert.equal(s[0].items.length, 1);
    assert.equal(s[0].items[0].name, 'X');
  });

  it('orderRawSubtotal sums non-voided only', () => {
    const o = {
      items: [
        { quantity: 2, price: 5 },
        { quantity: 1, price: 100, billAdjustment: { voided: true } },
      ],
    };
    assert.equal(orderRawSubtotal(o), 10);
  });

  it('cappedOfferDiscountForOrder', () => {
    assert.equal(
      cappedOfferDiscountForOrder({
        items: [{ quantity: 1, price: 10 }],
        appliedOffer: { discountAmount: 50 },
      }),
      10
    );
  });

  it('cancelled order contributes neither items nor offer discount to bill', () => {
    // Live order: 1 × ₹200 with a ₹30 offer
    // Cancelled order: 1 × ₹150 with a ₹50 offer — must be fully excluded
    const session = { manualDiscount: undefined };
    const orders = [
      {
        status: 'received',
        items: [{ name: 'Live', quantity: 1, price: 200 }],
        appliedOffer: { discountAmount: 30 },
      },
      {
        status: 'cancelled',
        items: [{ name: 'Ghost', quantity: 1, price: 150 }],
        appliedOffer: { discountAmount: 50 },
      },
    ];
    const b = computeSessionBill(session, orders, 0);
    // rawSubtotal counts ALL orders (legacy ordersRawSubtotal is unrestricted)
    // but the bill totals must only reflect the live order
    assert.equal(b.offerDiscountTotal, 30, 'cancelled order offer must not be subtracted');
    // grandTotal = 200 - 30 = 170 (no GST)
    assert.equal(b.grandTotal, 170, 'grandTotal must exclude cancelled order items and its offer');
    assert.equal(b.taxableValue, 170, 'taxableValue must reflect live order only');
  });

  it('computeSessionBill includes order charges + round-off', () => {
    const session = { manualDiscount: undefined };
    const orders = [{ items: [{ quantity: 1, price: 100 }], charges: [{ name: 'Packaging', amount: 10 }] }];
    const bill = computeSessionBill(session, orders, 5);
    assert.equal(bill.chargesTotal, 10);
    assert.deepEqual(bill.charges, [{ name: 'Packaging', amount: 10 }]);
    assert.equal(bill.grandTotal, 116); // round(110 + 5.5)
    assert.equal(bill.roundOff, 0.5);
  });
});
