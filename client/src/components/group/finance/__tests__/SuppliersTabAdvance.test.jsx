import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const applyChainAdvance = vi.fn(async () => ({}));
const getChainSuppliers = vi.fn();
vi.mock('../../../../api/supplierCredit.js', () => ({
  getChainSuppliers: (...a) => getChainSuppliers(...a),
  getChainSupplierSuggestions: vi.fn(async () => ({ suggestions: [] })),
  createChainSupplier: vi.fn(), updateChainSupplier: vi.fn(),
  getChainSupplierStatement: vi.fn(), previewChainPayment: vi.fn(), createChainPayment: vi.fn(), voidChainPayment: vi.fn(),
  applyChainAdvance: (...a) => applyChainAdvance(...a),
}));
const getGroupMe = vi.fn();
vi.mock('../../../../api/group.js', () => ({ getGroupMe: (...a) => getGroupMe(...a) }));

import SuppliersTab from '../SuppliersTab.jsx';

const withAdvance = { enabled: true, unlinked: [], chainSuppliers: [{ id: 'c1', name: 'Hyperpure', due: 100, advance: 60, advancePayments: [{ id: 'p1', unallocated: 60, headOffice: true }], links: [], byBranch: [{ restaurantId: 'r1', due: 100 }] }] };

describe('chain SuppliersTab — use advance', () => {
  it('an approver can use the advance; it applies every payment holding advance', async () => {
    const user = userEvent.setup();
    getGroupMe.mockResolvedValue({ member: null, branches: [] });
    getChainSuppliers.mockResolvedValue(withAdvance);
    render(<SuppliersTab />);
    await user.click(await screen.findByRole('button', { name: 'Use advance ₹60' }));
    await waitFor(() => expect(applyChainAdvance).toHaveBeenCalledWith('p1'));
  });

  it('a view-only member does not get the button', async () => {
    getGroupMe.mockResolvedValue({ member: { permissions: ['finance:chain-suppliers'] }, branches: [] });
    getChainSuppliers.mockResolvedValue(withAdvance);
    render(<SuppliersTab />);
    expect(await screen.findByText('Hyperpure')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Use advance/ })).toBeNull();
  });
});
