import { describe, it, expect } from 'vitest';
import { periodRange, buildPurchaseWorkbook } from '../purchaseExport.js';

describe('purchaseExport', () => {
  it('periodRange: today, Monday-start week, month', () => {
    const now = new Date(2026, 9, 7, 15); // Wed 7 Oct 2026
    expect(periodRange('today', now)).toEqual({ from: '2026-10-07', to: '2026-10-07' });
    expect(periodRange('week', now)).toEqual({ from: '2026-10-05', to: '2026-10-07' });
    expect(periodRange('month', now)).toEqual({ from: '2026-10-01', to: '2026-10-07' });
  });

  it('workbook has a lines sheet and an item summary sheet', () => {
    const wb = buildPurchaseWorkbook({
      rows: [{ at: '2026-10-01T06:00:00Z', supplierName: 'Rohit', item: 'Milk', quantity: 10, unit: 'litre', amount: 660, unitPrice: 66, mode: 'credit', creditStatus: 'unpaid', branchName: 'Virar' }],
      summary: [{ item: 'Milk', unit: 'litre', quantity: 10, spend: 660, avgPrice: 66, lastPrice: 66, prevAvgPrice: 62, changePct: 6.45 }],
    });
    expect(wb.SheetNames).toEqual(['Lines', 'Item summary']);
    expect(wb.Sheets.Lines.A1.v).toBe('Date');
    expect(wb.Sheets['Item summary'].H2.v).toBe(6.45);
  });
});
