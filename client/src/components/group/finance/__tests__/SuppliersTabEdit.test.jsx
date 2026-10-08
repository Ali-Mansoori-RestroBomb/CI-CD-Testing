import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const api = {
  getChainSuppliers: vi.fn(),
  getChainSupplierSuggestions: vi.fn(),
  createChainSupplier: vi.fn(async () => ({})),
  updateChainSupplier: vi.fn(async () => ({})),
  getChainSupplierStatement: vi.fn(),
  previewChainPayment: vi.fn(), createChainPayment: vi.fn(),
  voidChainPayment: vi.fn(async () => ({})),
  applyChainAdvance: vi.fn(),
};
vi.mock('../../../../api/supplierCredit.js', () => Object.fromEntries(Object.keys({
  getChainSuppliers: 1, getChainSupplierSuggestions: 1, createChainSupplier: 1, updateChainSupplier: 1, getChainSupplierStatement: 1,
  previewChainPayment: 1, createChainPayment: 1, voidChainPayment: 1, applyChainAdvance: 1,
}).map((k) => [k, (...a) => api[k](...a)])));
const getGroupMe = vi.fn();
vi.mock('../../../../api/group.js', () => ({ getGroupMe: (...a) => getGroupMe(...a) }));

import SuppliersTab from '../SuppliersTab.jsx';

const HP = { id: 'c1', name: 'Hyperpure', due: 100, advance: 0, advancePayments: [], byBranch: [{ restaurantId: 'r1', due: 100 }],
  links: [{ restaurantId: 'r1', supplierId: 's1', branchName: 'Virar', supplierName: 'Hyperpure' }, { restaurantId: 'r2', supplierId: 's2', branchName: 'Evershine', supplierName: 'HP' }] };

describe('chain SuppliersTab — undo and edit', () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockClear());
    getGroupMe.mockResolvedValue({ member: null, branches: [] });
    api.getChainSuppliers.mockResolvedValue({ enabled: true, chainSuppliers: [HP], unlinked: [] });
    api.getChainSupplierSuggestions.mockResolvedValue({ suggestions: [], available: [
      { restaurantId: 'r1', branchName: 'Virar', suppliers: [{ supplierId: 'a1', name: 'Local vendor' }] },
      { restaurantId: 'r2', branchName: 'Evershine', suppliers: [{ supplierId: 'b1', name: 'Ramesh' }] },
    ] });
    api.getChainSupplierStatement.mockResolvedValue({ opening: 0, closing: -20, advance: 0, rows: [
      { kind: 'bill', id: 'b1', at: '2026-09-01T06:00:00Z', branchName: 'Virar', amount: 100, balance: 100 },
      { kind: 'payment', id: 'p1', at: '2026-09-02T06:00:00Z', branchName: 'Head office', headOffice: true, mode: 'bank', amount: 120, balance: -20 },
      { kind: 'payment', id: 'p2', at: '2026-09-03T06:00:00Z', branchName: 'Virar', headOffice: false, mode: 'cash', amount: 0, balance: -20 },
    ] });
  });

  it('a head-office payment in the statement can be voided (outlet payments cannot)', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<SuppliersTab />);
    await user.click(await screen.findByRole('button', { name: 'Statement' }));
    const voids = await screen.findAllByRole('button', { name: 'Void' });
    expect(voids).toHaveLength(1);
    await user.click(voids[0]);
    await waitFor(() => expect(api.voidChainPayment).toHaveBeenCalledWith('p1', expect.any(String)));
    window.confirm.mockRestore();
  });

  it('Edit renames and unlinks an outlet', async () => {
    const user = userEvent.setup();
    render(<SuppliersTab />);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: /Edit Hyperpure/ });
    const name = within(dialog).getByLabelText('Name');
    await user.clear(name); await user.type(name, 'Hyperpure Foods');
    await user.click(within(dialog).getByLabelText(/Evershine/));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateChainSupplier).toHaveBeenCalledWith('c1', { name: 'Hyperpure Foods', links: [{ restaurantId: 'r1', supplierId: 's1' }] }));
  });

  it('Edit can deactivate', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<SuppliersTab />);
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(api.updateChainSupplier).toHaveBeenCalledWith('c1', { isActive: false }));
    window.confirm.mockRestore();
  });

  it('Link suppliers can link by hand, picking any unlinked outlet supplier per branch', async () => {
    const user = userEvent.setup();
    render(<SuppliersTab />);
    await user.click(await screen.findByRole('button', { name: /Link suppliers/ }));
    const dialog = screen.getByRole('dialog', { name: 'Link suppliers' });
    await user.type(await within(dialog).findByLabelText('Chain supplier name'), 'Local veg');
    await user.selectOptions(within(dialog).getByLabelText('Virar supplier'), 'a1');
    await user.selectOptions(within(dialog).getByLabelText('Evershine supplier'), 'b1');
    await user.click(within(dialog).getByRole('button', { name: 'Link 2 suppliers' }));
    await waitFor(() => expect(api.createChainSupplier).toHaveBeenCalledWith({ name: 'Local veg', links: [{ restaurantId: 'r1', supplierId: 'a1' }, { restaurantId: 'r2', supplierId: 'b1' }] }));
  });
  it('a negative balance in the chain statement reads as advance', async () => {
    const user = userEvent.setup();
    render(<SuppliersTab />);
    await user.click(await screen.findByRole('button', { name: 'Statement' }));
    expect((await screen.findAllByText(/bal ₹20 advance/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/₹-20/)).toBeNull();
  });
});
