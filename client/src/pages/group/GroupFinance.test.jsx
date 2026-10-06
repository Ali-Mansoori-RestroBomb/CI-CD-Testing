import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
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
  getChainSuppliers: vi.fn().mockResolvedValue({ chainSuppliers: [], unlinked: [] }),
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

describe('GroupFinance', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the finance tabs', () => {
    render(<MemoryRouter><GroupFinance/></MemoryRouter>);
    expect(screen.getByRole('button', { name: /P&L/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /GST/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cash/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approvals/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Suppliers/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Purchases/i })).toBeInTheDocument();
  });

  it('defaults to the P&L tab as active', () => {
    render(<MemoryRouter><GroupFinance/></MemoryRouter>);
    const pnlBtn = screen.getByRole('button', { name: /P&L/i });
    expect(pnlBtn.className).toMatch(/border-ledger-brand/);
  });
});
