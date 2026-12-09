import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../../../api/billsV2.js', () => ({ billsConfig: vi.fn(), listBills: vi.fn(), createBill: vi.fn() }));
vi.mock('../BillSheet.jsx', () => ({ default: ({ billId }) => <div>Sheet for {billId ?? 'new'}</div> }));
const mockUseRestaurant = vi.fn();
vi.mock('../../../../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => mockUseRestaurant() }));

import * as api from '../../../../../../api/billsV2.js';
import BillsGate from '../BillsGate.jsx';

const wrap = (path = '/inventory/bills') => render(<MemoryRouter initialEntries={[path]}><BillsGate /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { inventoryV2: true, supplierBillsV2: true } });
  api.billsConfig.mockResolvedValue({ data: { extractionEnabled: false, maxFiles: 5 } });
  api.listBills.mockResolvedValue({ data: { bills: [
    { _id: 'b1', supplierName: 'Hyperpure', invoiceNumber: 'HP-9', invoiceDate: '2026-10-01', status: 'review', totals: { grandTotal: 1260 }, lineCount: 2 },
    { _id: 'b2', supplierName: null, supplierNameRaw: 'Ram Traders', invoiceNumber: '', status: 'posted', totals: { grandTotal: 300 }, lineCount: 1 },
  ] } });
});

describe('Bills screen', () => {
  it('(a) lists bills with supplier, number, status and total', async () => {
    wrap();
    expect(await screen.findByText('Hyperpure')).toBeInTheDocument();
    const row = within(screen.getByRole('button', { name: /Hyperpure/ }));
    expect(row.getByText('HP-9')).toBeInTheDocument();
    expect(row.getByText('To review')).toBeInTheDocument(); // the tab has the same text; look inside the row
    expect(screen.getByText('Ram Traders')).toBeInTheDocument();
    expect(screen.getByText('(no number)')).toBeInTheDocument();
  });

  it('(b) status tabs filter on the server', async () => {
    wrap();
    await screen.findByText('Hyperpure');
    fireEvent.click(screen.getByRole('tab', { name: 'To review' }));
    await waitFor(() => expect(api.listBills).toHaveBeenLastCalledWith('r1', { status: 'draft,extracting,review,failed' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Posted' }));
    await waitFor(() => expect(api.listBills).toHaveBeenLastCalledWith('r1', { status: 'posted' }));
  });

  it('(c) Add bill opens a new sheet; a row opens its bill; ?bill= opens directly', async () => {
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: 'Add bill' }));
    expect(screen.getByText('Sheet for new')).toBeInTheDocument();
    wrap('/inventory/bills?bill=b2');
    expect(await screen.findByText('Sheet for b2')).toBeInTheDocument();
  });

  it('(d) the flag off shows a message, not the screen', async () => {
    mockUseRestaurant.mockReturnValue({ _id: 'r1', flags: { inventoryV2: true } });
    wrap();
    expect(screen.getByText(/Bills are off for this outlet/)).toBeInTheDocument();
    expect(api.listBills).not.toHaveBeenCalled();
  });

  it('(e) Upload bill appears only when reading is on, and opens a new upload draft', async () => {
    api.billsConfig.mockResolvedValue({ data: { extractionEnabled: true, maxFiles: 5 } });
    api.createBill.mockResolvedValue({ data: { bill: { _id: 'b5' } } });
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: 'Upload bill' }));
    await waitFor(() => expect(api.createBill).toHaveBeenCalledWith('r1', { source: 'upload' }));
    expect(await screen.findByText('Sheet for b5')).toBeInTheDocument();
  });
  it('a posted bill shows whether it is paid', async () => {
    api.listBills.mockResolvedValue({ data: { bills: [
      { _id: 'p1', status: 'posted', totals: { grandTotal: 500 }, payment: { status: 'partial', paid: 200, outstanding: 300 }, invoiceNumber: 'P-1', supplierName: 'A', lineCount: 1, fileCount: 0 },
      { _id: 'p2', status: 'posted', totals: { grandTotal: 100 }, payment: { status: 'paid', paid: 100, outstanding: 0 }, invoiceNumber: 'P-2', supplierName: 'A', lineCount: 1, fileCount: 0 },
    ] } });
    wrap();
    expect(await screen.findByText('Posted · ₹300 to pay')).toBeTruthy();
    expect(screen.getByText('Posted · Paid')).toBeTruthy();
  });
});
