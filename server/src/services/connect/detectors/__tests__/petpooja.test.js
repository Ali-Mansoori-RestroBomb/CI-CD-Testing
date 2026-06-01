import { test, expect } from 'vitest';
import * as petpooja from '../petpooja.js';

test('high confidence on Petpooja-style headers', () => {
  const headers = ['Restaurant ID', 'Bill No', 'Date', 'KOT', 'Customer Name', 'Customer Phone', 'Bill Amount', 'Discount'];
  expect(petpooja.detect(headers, [])).toBeGreaterThanOrEqual(0.80);
});

test('low confidence on TmBill-style headers', () => {
  const headers = ['tmbill_id', 'order_total', 'created_on'];
  expect(petpooja.detect(headers, [])).toBeLessThan(0.50);
});

test('mapOrders maps Petpooja columns to canonical', () => {
  const rows = [{
    'Bill No': 'PJ-101',
    'Date': '2026-05-01 14:35:00',
    'Bill Amount': '350.00',
    'Customer Phone': '+919999999999',
    'Customer Name': 'A. Customer',
    'Payment Mode': 'UPI',
    'Order Type': 'Dine-In',
    'Items': 'Paneer Tikka x 2 @ 250; Naan x 3 @ 30',
  }];
  const out = petpooja.mapOrders(rows);
  expect(out[0]).toMatchObject({
    externalOrderId: 'PJ-101',
    total: 350.0,
    paymentMethod: 'upi',
    customer: { name: 'A. Customer', phone: '+919999999999' },
  });
  expect(out[0].items).toHaveLength(2);
  expect(out[0].items[0]).toMatchObject({ name: 'Paneer Tikka', quantity: 2, price: 250 });
});

test('mapMenu filters rows without item id or name', () => {
  const rows = [
    { 'Item ID': 'IT1', 'Item Name': 'Tea', 'Category': 'Beverage', 'Price': '40' },
    { 'Item ID': 'IT2', 'Item Name': '', 'Category': 'X', 'Price': '0' },
    { 'Item Name': 'Coffee' }, // no id
  ];
  const out = petpooja.mapMenu(rows);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ externalItemId: 'IT1', name: 'Tea' });
});
