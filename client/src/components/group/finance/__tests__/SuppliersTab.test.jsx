import { describe, it, expect, vi } from 'vitest';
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

import SuppliersTab from '../SuppliersTab.jsx';

describe('chain SuppliersTab', () => {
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
});
