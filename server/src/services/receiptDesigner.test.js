// server/src/services/receiptDesigner.test.js
// Tests that billLayout.businessName, addressLine, and showUpiQr/paymentConfig.upiId
// are rendered in both ESC/POS and PDF bill outputs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscPosSessionInvoice } from './printer.service.js';
import { generateInvoicePdf } from './invoice.service.js';
import { pdfContainsText } from './_pdfTestUtil.js';

const BASE_ESCPOS = {
  restaurant: {
    name: 'Default Name',
    settings: {
      billLayout: {
        businessName: 'KEBABJI',
        addressLine: 'Bandra',
        showUpiQr: true,
      },
    },
    paymentConfig: { upiId: 'cafe@okhdfc' },
  },
  table: { tableNumber: 5 },
  orders: [{ orderNumber: 'O1', items: [{ name: 'Kebab Roll', quantity: 2, price: 150 }] }],
  gstBreakdown: {
    taxableValue: 300,
    cgstPercent: 2.5,
    sgstPercent: 2.5,
    cgstAmount: 7.5,
    sgstAmount: 7.5,
    totalTax: 15,
    grandTotal: 315,
  },
  billSummary: { rawSubtotal: 300, charges: [], chargesTotal: 0, roundOff: 0 },
  invoiceNumber: '000042',
};

const BASE_PDF = {
  restaurant: {
    name: 'Default Name',
    settings: {
      billLayout: {
        businessName: 'KEBABJI',
        addressLine: 'Bandra',
        showUpiQr: true,
      },
    },
    paymentConfig: { upiId: 'cafe@okhdfc' },
  },
  table: { tableNumber: 5 },
  orders: [{ items: [{ name: 'Kebab Roll', quantity: 2, price: 150 }] }],
  gstBreakdown: {
    taxableValue: 300,
    cgstPercent: 2.5,
    sgstPercent: 2.5,
    cgstAmount: 7.5,
    sgstAmount: 7.5,
    totalTax: 15,
    grandTotal: 315,
  },
  billSummary: { rawSubtotal: 300, charges: [], chargesTotal: 0, roundOff: 0 },
  invoiceNumber: '000042',
};

describe('receipt designer — ESC/POS', () => {
  test('uses businessName in header instead of restaurant.name', () => {
    const buf = buildEscPosSessionInvoice(BASE_ESCPOS);
    const text = buf.toString('utf8');
    assert.ok(text.includes('KEBABJI'), 'businessName should appear');
  });

  test('prints addressLine when set', () => {
    const buf = buildEscPosSessionInvoice(BASE_ESCPOS);
    const text = buf.toString('utf8');
    assert.ok(text.includes('Bandra'), 'addressLine should appear');
  });

  test('emits UPI marker when showUpiQr=true and upiId set', () => {
    const buf = buildEscPosSessionInvoice(BASE_ESCPOS);
    const text = buf.toString('utf8');
    assert.ok(
      text.includes('upi://') || text.includes('cafe@okhdfc'),
      'UPI URI or upiId should appear in ESC/POS output',
    );
  });

  test('UPI marker is absent when showUpiQr=false', () => {
    const noUpi = {
      ...BASE_ESCPOS,
      restaurant: {
        ...BASE_ESCPOS.restaurant,
        settings: {
          billLayout: {
            ...BASE_ESCPOS.restaurant.settings.billLayout,
            showUpiQr: false,
          },
        },
        paymentConfig: { upiId: 'cafe@okhdfc' },
      },
    };
    const buf = buildEscPosSessionInvoice(noUpi);
    const text = buf.toString('utf8');
    assert.equal(text.includes('upi://'), false, 'UPI URI must not appear when showUpiQr=false');
    assert.equal(text.includes('cafe@okhdfc'), false, 'upiId must not appear when showUpiQr=false');
  });

  test('UPI marker is absent when upiId is missing', () => {
    const noUpiId = {
      ...BASE_ESCPOS,
      restaurant: {
        ...BASE_ESCPOS.restaurant,
        paymentConfig: {},
      },
    };
    const buf = buildEscPosSessionInvoice(noUpiId);
    const text = buf.toString('utf8');
    assert.equal(text.includes('upi://'), false);
  });

  test('falls back to restaurant.name when businessName is empty', () => {
    const fallback = {
      ...BASE_ESCPOS,
      restaurant: {
        ...BASE_ESCPOS.restaurant,
        name: 'My Restaurant',
        settings: {
          billLayout: { businessName: '' },
        },
      },
    };
    const buf = buildEscPosSessionInvoice(fallback);
    assert.ok(buf.toString('utf8').includes('My Restaurant'));
  });
});

describe('receipt designer — PDF', () => {
  test('uses businessName in PDF header', async () => {
    const buf = await generateInvoicePdf(BASE_PDF);
    assert.ok(await pdfContainsText(buf, 'KEBABJI'), 'businessName should appear in PDF');
  });

  test('prints addressLine in PDF', async () => {
    const buf = await generateInvoicePdf(BASE_PDF);
    assert.ok(await pdfContainsText(buf, 'Bandra'), 'addressLine should appear in PDF');
  });

  test('emits UPI marker in PDF when showUpiQr=true and upiId set', async () => {
    const buf = await generateInvoicePdf(BASE_PDF);
    const hasUri = await pdfContainsText(buf, 'upi://');
    const hasId = await pdfContainsText(buf, 'cafe@okhdfc');
    assert.ok(hasUri || hasId, 'UPI URI or upiId should appear in PDF');
  });

  test('UPI marker is absent in PDF when showUpiQr=false', async () => {
    const noUpi = {
      ...BASE_PDF,
      restaurant: {
        ...BASE_PDF.restaurant,
        settings: {
          billLayout: {
            ...BASE_PDF.restaurant.settings.billLayout,
            showUpiQr: false,
          },
        },
        paymentConfig: { upiId: 'cafe@okhdfc' },
      },
    };
    const buf = await generateInvoicePdf(noUpi);
    assert.equal(await pdfContainsText(buf, 'upi://'), false);
    assert.equal(await pdfContainsText(buf, 'cafe@okhdfc'), false);
  });
});
