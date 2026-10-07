import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../api/group.js', () => ({
  getGroupPnl: vi.fn().mockResolvedValue({}),
  getGroupGst: vi.fn().mockResolvedValue({}),
  getGroupCash: vi.fn().mockResolvedValue({}),
  getGroupApprovals: vi.fn().mockResolvedValue({}),
  actGroupApproval: vi.fn().mockResolvedValue({}),
  getGroupMe: vi.fn().mockResolvedValue({ member: null, branches: [] }),
}));

vi.mock('../../api/supplierCredit.js', () => ({
  getChainSuppliers: vi.fn().mockResolvedValue({ enabled: true, chainSuppliers: [], unlinked: [] }),
  getChainSupplierSuggestions: vi.fn().mockResolvedValue({ suggestions: [] }),
  createChainSupplier: vi.fn(),
  updateChainSupplier: vi.fn(),
  getChainSupplierStatement: vi.fn(),
  previewChainPayment: vi.fn(),
  createChainPayment: vi.fn(),
  voidChainPayment: vi.fn(),
  getChainPurchases: vi.fn().mockResolvedValue({ summary: [], rows: [], total: 0, page: 1, pages: 1 }),
}));

import GroupFinance from './GroupFinance.jsx';
import { getChainSuppliers } from '../../api/supplierCredit.js';

describe('GroupFinance', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the finance tabs', async () => {
    render(<MemoryRouter><GroupFinance/></MemoryRouter>);
    expect(screen.getByRole('button', { name: /P&L/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /GST/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cash/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approvals/i })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Suppliers/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Purchases/i })).toBeInTheDocument();
    expect(getChainSuppliers).toHaveBeenCalledWith({ enabledOnly: 1 });
  });

  it('hides Suppliers and Purchases when no branch has supplier credit on', async () => {
    getChainSuppliers.mockResolvedValueOnce({ enabled: false });
    render(<MemoryRouter><GroupFinance/></MemoryRouter>);
    await waitFor(() => expect(getChainSuppliers).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('button', { name: /Suppliers/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Purchases/i })).not.toBeInTheDocument();
  });

  it('defaults to the P&L tab as active', () => {
    render(<MemoryRouter><GroupFinance/></MemoryRouter>);
    const pnlBtn = screen.getByRole('button', { name: /P&L/i });
    expect(pnlBtn.className).toMatch(/border-ledger-brand/);
  });
});
