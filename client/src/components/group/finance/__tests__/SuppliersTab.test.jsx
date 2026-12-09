import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const createChainSupplier = vi.fn(async () => ({}));
vi.mock('../../../../api/supplierCredit.js', () => ({
  getChainSuppliers: vi.fn(async () => ({
    chainSuppliers: [{ id: 'c1', name: 'Hyperpure', due: 28012, advance: 0, links: [], byBranch: [{ restaurantId: 'r1', due: 9400 }, { restaurantId: 'r2', due: 18612 }] }],
    unlinked: [{ restaurantId: 'r1', branchName: 'Virar', supplierId: 's9', name: 'Local vendor', due: 1200 }],
  })),
  getChainSupplierSuggestions: vi.fn(async () => ({ suggestions: [{ name: 'SES Trading', links: [{ restaurantId: 'r1', supplierId: 'a', branchName: 'Cafe' }, { restaurantId: 'r2', supplierId: 'b', branchName: 'Virar' }] }] })),
  createChainSupplier: (...a) => createChainSupplier(...a),
  getChainSupplierStatement: vi.fn(), previewChainPayment: vi.fn(), createChainPayment: vi.fn(),
}));

const getGroupMe = vi.fn();
vi.mock('../../../../api/group.js', () => ({ getGroupMe: (...a) => getGroupMe(...a) }));

import SuppliersTab from '../SuppliersTab.jsx';

const OWNER = { member: null, branches: [] };
const VIEW_ONLY_MEMBER = { member: { title: 'Analyst', permissions: ['finance:chain-suppliers'], branches: [] }, branches: [] };
const APPROVER_MEMBER = { member: { title: 'CFO', permissions: ['finance:approve'], branches: [] }, branches: [] };

describe('chain SuppliersTab', () => {
  beforeEach(() => {
    getGroupMe.mockReset();
    getGroupMe.mockResolvedValue(OWNER);
  });

  it('shows chain dues, unlinked dues, and links a suggestion only when confirmed', async () => {
    const user = userEvent.setup();
    render(<SuppliersTab />);
    expect(await screen.findByText('Hyperpure')).toBeInTheDocument();
    expect(screen.getByText('₹28,012')).toBeInTheDocument();
    expect(screen.getByText(/Local vendor/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Link suppliers/ }));
    const boxes = await screen.findAllByRole('checkbox');
    boxes.forEach((b) => expect(b).not.toBeChecked());
    await user.click(boxes[0]); await user.click(boxes[1]);
    await user.click(screen.getByRole('button', { name: /Link 2 suppliers as SES Trading/ }));
    await waitFor(() => expect(createChainSupplier).toHaveBeenCalledWith({ name: 'SES Trading', links: [{ restaurantId: 'r1', supplierId: 'a' }, { restaurantId: 'r2', supplierId: 'b' }] }));
  });

  it('a member with only finance:chain-suppliers sees dues but no Pay / Link buttons, and a view-only notice', async () => {
    getGroupMe.mockResolvedValue(VIEW_ONLY_MEMBER);
    render(<SuppliersTab />);
    expect(await screen.findByText('Hyperpure')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Link suppliers/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Pay$/ })).toBeNull();
    expect(screen.getByText(/View only — you can see dues but not pay or link suppliers\./)).toBeInTheDocument();
  });

  it('a member with finance:approve sees Pay and Link suppliers', async () => {
    getGroupMe.mockResolvedValue(APPROVER_MEMBER);
    render(<SuppliersTab />);
    expect(await screen.findByText('Hyperpure')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Link suppliers/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Pay$/ })).toBeInTheDocument();
    expect(screen.queryByText(/View only/)).toBeNull();
  });

  it('the owner sees Pay and Link suppliers', async () => {
    render(<SuppliersTab />);
    expect(await screen.findByText('Hyperpure')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Link suppliers/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Pay$/ })).toBeInTheDocument();
  });

  it('fails closed (hides actions) when getGroupMe errors', async () => {
    getGroupMe.mockRejectedValue(new Error('network'));
    render(<SuppliersTab />);
    expect(await screen.findByText('Hyperpure')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Link suppliers/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Pay$/ })).toBeNull();
    expect(screen.getByText(/View only/)).toBeInTheDocument();
  });
});
