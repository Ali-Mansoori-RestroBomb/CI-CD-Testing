import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../../../api/purchasingV2.js', () => ({ getOrderTimeline: vi.fn() }));
import * as api from '../../../../../../api/purchasingV2.js';
import PoTimeline from '../PoTimeline.jsx';

beforeEach(() => vi.clearAllMocks());

describe('PoTimeline', () => {
  it('shows each step, receipts with damage, bills linked to the bill screen, and the bill status', async () => {
    api.getOrderTimeline.mockResolvedValue({ data: { invoiceStatus: 'partial', bills: [], events: [
      { kind: 'created', at: '2026-10-01T04:00:00Z' },
      { kind: 'sent', at: '2026-10-01T05:00:00Z', via: 'whatsapp' },
      { kind: 'confirmed', at: '2026-10-01T06:00:00Z', expectedDeliveryAt: '2026-10-03T00:00:00Z' },
      { kind: 'received', at: '2026-10-02T06:00:00Z', lines: [{ name: 'Milk', unit: 'litre', arrived: 18, damaged: 2 }] },
      { kind: 'bill', at: '2026-10-02T07:00:00Z', billId: 'b1', invoiceNumber: 'AD-77', status: 'draft', grandTotal: 1050 },
      { kind: 'payment', at: '2026-10-02T08:00:00Z', amount: 1050, mode: 'cash' },
      { kind: 'received', at: '2026-10-01T03:00:00Z', beforeTracking: true, lines: [{ name: 'Milk', unit: 'litre', arrived: 2, damaged: 0 }] },
    ] } });
    render(<MemoryRouter><PoTimeline rid="r1" poId="po1" /></MemoryRouter>);
    expect(await screen.findByText('Sent on WhatsApp')).toBeInTheDocument();
    expect(screen.getByText(/Milk: 18 litre arrived, 2 damaged/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Bill AD-77/ })).toHaveAttribute('href', '/inventory/bills?bill=b1');
    expect(screen.getByText('Partly billed')).toBeInTheDocument();
    expect(screen.getByText(/Paid ₹1,050 cash/)).toBeInTheDocument();
    expect(screen.getByText(/Received earlier: Milk: 2 litre arrived/)).toBeInTheDocument();
  });
});
