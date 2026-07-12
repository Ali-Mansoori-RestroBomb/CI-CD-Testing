import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../api/group.js', () => ({
  getGroupPnl: vi.fn().mockResolvedValue({}),
  getGroupGst: vi.fn().mockResolvedValue({}),
  getGroupCash: vi.fn().mockResolvedValue({}),
  getGroupApprovals: vi.fn().mockResolvedValue({}),
  actGroupApproval: vi.fn().mockResolvedValue({}),
}));

import GroupFinance from './GroupFinance.jsx';

describe('GroupFinance', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the four finance tabs', () => {
    render(<MemoryRouter><GroupFinance/></MemoryRouter>);
    expect(screen.getByRole('button', { name: /P&L/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /GST/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cash/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approvals/i })).toBeInTheDocument();
  });

  it('defaults to the P&L tab as active', () => {
    render(<MemoryRouter><GroupFinance/></MemoryRouter>);
    const pnlBtn = screen.getByRole('button', { name: /P&L/i });
    expect(pnlBtn.className).toMatch(/border-ledger-brand/);
  });
});
