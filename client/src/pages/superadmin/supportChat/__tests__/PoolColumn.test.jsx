import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/supportChat.js', () => ({ claimTicket: vi.fn() }));
import * as api from '../../../../api/supportChat.js';
import PoolColumn from '../PoolColumn.jsx';

const row = (o = {}) => ({ _id: 't1', restaurantName: 'Spice Hub', category: 'billing', priority: 'normal', status: 'open', subject: 'Printer down', lastMessagePreview: 'KOT will not print', ageMs: 5 * 60000, createdAt: '2026-10-02T10:00:00Z', ...o });
const base = { pool: { open: [row()], claimedByOthers: [], online: [] }, stale: new Set(), onClaimed: vi.fn(), onGone: vi.fn(), onRefresh: vi.fn() };
const ui = (p = {}) => render(<PoolColumn {...base} {...p} />);

describe('PoolColumn', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('Claim calls claimTicket and hands the claimed row up', async () => {
    api.claimTicket.mockResolvedValue({ ticket: row({ status: 'claimed' }) });
    ui();
    fireEvent.click(screen.getByRole('button', { name: /claim/i }));
    await waitFor(() => expect(base.onClaimed).toHaveBeenCalledWith(expect.objectContaining({ _id: 't1' })));
    expect(api.claimTicket).toHaveBeenCalledWith('t1');
  });

  it('claim 409 shows "Claimed by Ravi", drops the row and refreshes', async () => {
    api.claimTicket.mockRejectedValue({ response: { status: 409, data: { error: 'Already claimed by Ravi', claimedByName: 'Ravi' } } });
    ui();
    fireEvent.click(screen.getByRole('button', { name: /claim/i }));
    expect(await screen.findByText('Claimed by Ravi')).toBeTruthy();
    expect(base.onGone).toHaveBeenCalledWith('t1');
    expect(base.onRefresh).toHaveBeenCalled();
    expect(base.onClaimed).not.toHaveBeenCalled();
  });

  it('claimed-by-others rows show only the summary: no preview, subject, contact or Claim button', () => {
    const others = { ...row({ _id: 't2', status: 'claimed', claimedByName: 'Ravi', restaurantName: 'Zaika' }),
      // Defensive: even if a server regression leaked these, the column must not print them.
      subject: 'LEAK-SUBJECT', lastMessagePreview: 'LEAK-PREVIEW', ownerPhone: 'LEAK-PHONE', body: 'LEAK-BODY' };
    const { container } = ui({ pool: { open: [], claimedByOthers: [others], online: [] } });
    expect(screen.getByText('Zaika')).toBeTruthy();
    expect(screen.getByText(/claimed by ravi/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /claim$/i })).toBeNull();
    expect(container.textContent).not.toMatch(/LEAK/);
    expect(container.querySelector('[data-row="t2"]').className).toMatch(/opacity-60/);
  });

  it('open rows show the triage preview, oldest first', () => {
    ui({ pool: { open: [row({ _id: 'new', restaurantName: 'Newer', createdAt: '2026-10-02T11:00:00Z' }), row({ _id: 'old', restaurantName: 'Older', createdAt: '2026-10-02T09:00:00Z' })], claimedByOthers: [], online: [] } });
    expect(screen.getAllByText('KOT will not print').length).toBe(2);
    const names = screen.getAllByTestId('pool-name').map((n) => n.textContent);
    expect(names).toEqual(['Older', 'Newer']);
  });

  it('stale rows get the red style', () => {
    const { container } = ui({ stale: new Set(['t1']) });
    expect(container.querySelector('[data-row="t1"]').className).toMatch(/border-red-400/);
  });

  it('header counts online admins by role', () => {
    ui({ pool: { open: [], claimedByOthers: [], online: [{ id: 'a', name: 'A', role: 'support' }, { id: 'b', name: 'B', role: 'sales' }, { id: 'c', name: 'C', role: 'support' }] } });
    expect(screen.getByText(/3 admins online \(2 Tech, 1 Sales\)/)).toBeTruthy();
  });
});
