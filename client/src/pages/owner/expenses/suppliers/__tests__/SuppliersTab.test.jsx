import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../../../api/supplierCredit.js', () => ({
  getSupplierDues: vi.fn(async () => ({ suppliers: [
    { supplierId: 's1', name: 'Vasundhra', due: 41890, oldestUnpaidAt: '2026-08-01T00:00:00Z', advance: 0, pendingCount: 2, billCount: 23 },
    { supplierId: null, name: 'No supplier', due: 1200, oldestUnpaidAt: '2026-08-03T00:00:00Z', advance: 0, pendingCount: 0, billCount: 3 },
  ] })),
}));

import SuppliersTab from '../SuppliersTab.jsx';

describe('SuppliersTab', () => {
  it('lists suppliers by amount due with pending count', async () => {
    render(<SuppliersTab restaurantId="r1" canVoid />);
    expect(await screen.findByText('Vasundhra')).toBeInTheDocument();
    expect(screen.getByText('₹41,890')).toBeInTheDocument();
    expect(screen.getByText(/2 awaiting approval/)).toBeInTheDocument();
    expect(screen.getByText('No supplier')).toBeInTheDocument();
  });
});
