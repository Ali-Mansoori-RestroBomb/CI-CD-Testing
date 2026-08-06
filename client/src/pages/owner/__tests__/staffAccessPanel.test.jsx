// The Access panel opens where the owner is looking (#28).
//
// First cut rendered it after the whole staff.map(), so it always landed at the
// FOOT of the table. On a nine-person team that is below the fold — clicking
// Access looked like nothing happening at all.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

/** The level button for one area, e.g. setLevel('Inventory', 'View only'). */
const setLevel = (area, level) =>
  within(screen.getByRole('group', { name: new RegExp(`${area} access level`, 'i') }))
    .getByRole('button', { name: level });

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: [] })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import StaffAccessEditor from '../../../components/owner/StaffAccessEditor.jsx';

const MEMBER = { _id: 'm1', name: 'Meena Nair', email: 'meena@demo.com', role: 'captain' };

/** The panel as the Team page mounts it: one full-width row inside a table. */
function PanelInRow({ member = MEMBER }) {
  return (
    <table><tbody>
      <tr><td>{member.name}</td></tr>
      <tr><td colSpan={5}>
        <StaffAccessEditor restaurantId="r1" member={member} onSaved={() => {}} onCancel={() => {}} />
      </td></tr>
    </tbody></table>
  );
}

describe('StaffAccessEditor', () => {
  beforeEach(() => vi.clearAllMocks());

  it('names the member being edited, so the owner knows whose access this is', () => {
    render(<PanelInRow />);
    expect(screen.getByText(/Access for Meena Nair/)).toBeTruthy();
  });

  it('offers None / View only / Full for each area', () => {
    render(<PanelInRow />);
    const group = screen.getByRole('group', { name: /Orders & tables access level/i });
    expect(within(group).getByRole('button', { name: 'None' })).toBeTruthy();
    expect(within(group).getByRole('button', { name: 'View only' })).toBeTruthy();
    expect(within(group).getByRole('button', { name: 'Full' })).toBeTruthy();
  });

  it('starts on None everywhere and says the member has full role access', () => {
    render(<PanelInRow />);
    expect(screen.getByText(/Full access for their role/i)).toBeTruthy();
  });

  it('warns that saving signs the member out', async () => {
    render(<PanelInRow />);
    fireEvent.click(setLevel('Orders & tables', 'Full'));
    expect(screen.getByText(/signed out/i)).toBeTruthy();
  });

  it('Full sends the bare module key', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow />);
    fireEvent.click(setLevel('Orders & tables', 'Full'));
    fireEvent.click(screen.getByRole('button', { name: /save access/i }));

    expect(axios.patch).toHaveBeenCalledWith(
      '/restaurants/r1/staff/m1/permissions',
      { permissions: ['orders'] }
    );
  });

  it('View only sends the :view key', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow />);
    fireEvent.click(setLevel('Orders & tables', 'View only'));
    fireEvent.click(screen.getByRole('button', { name: /save access/i }));

    expect(axios.patch).toHaveBeenCalledWith(
      '/restaurants/r1/staff/m1/permissions',
      { permissions: ['orders:view'] }
    );
  });

  it('extra write powers appear ONLY on View only', () => {
    // On Full they would be meaningless; on None, misleading.
    render(<PanelInRow />);
    expect(screen.queryByLabelText(/Settle bills/i)).toBeNull();
    fireEvent.click(setLevel('Orders & tables', 'View only'));
    expect(screen.getByLabelText(/Settle bills/i)).toBeTruthy();
    fireEvent.click(setLevel('Orders & tables', 'Full'));
    expect(screen.queryByLabelText(/Settle bills/i)).toBeNull();
  });

  it('hands back one write power on top of view-only', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow />);
    fireEvent.click(setLevel('Orders & tables', 'View only'));
    fireEvent.click(screen.getByLabelText(/Settle bills/i));
    fireEvent.click(screen.getByRole('button', { name: /save access/i }));

    expect(axios.patch).toHaveBeenCalledWith(
      '/restaurants/r1/staff/m1/permissions',
      { permissions: ['orders:view', 'orders:settle'] }
    );
  });

  it('switching a module to None clears its extras', async () => {
    // Otherwise a stale "orders:settle" would survive with no view access.
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow />);
    fireEvent.click(setLevel('Orders & tables', 'View only'));
    fireEvent.click(screen.getByLabelText(/Settle bills/i));
    fireEvent.click(setLevel('Orders & tables', 'None'));
    fireEvent.click(screen.getByRole('button', { name: /save access/i }));

    expect(axios.patch).toHaveBeenCalledWith(
      '/restaurants/r1/staff/m1/permissions',
      { permissions: [] }
    );
  });

  it('offers "Restore full access" only to an already-restricted member', () => {
    const { unmount } = render(<PanelInRow />);
    expect(screen.queryByRole('button', { name: /restore full access/i })).toBeNull();
    unmount();

    render(<PanelInRow member={{ ...MEMBER, permissions: ['orders'] }} />);
    expect(screen.getByRole('button', { name: /restore full access/i })).toBeTruthy();
  });

  it('restoring sends null, not an empty array', async () => {
    // [] would be ambiguous with "ticked nothing"; null is unmistakably
    // "no restriction".
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow member={{ ...MEMBER, permissions: ['orders'] }} />);
    fireEvent.click(screen.getByRole('button', { name: /restore full access/i }));

    expect(axios.patch).toHaveBeenCalledWith(
      '/restaurants/r1/staff/m1/permissions',
      { permissions: null }
    );
  });

  it('reflects what the member already has', () => {
    render(<PanelInRow member={{ ...MEMBER, permissions: ['orders', 'menu:view'] }} />);
    expect(setLevel('Orders & tables', 'Full').getAttribute('aria-pressed')).toBe('true');
    expect(setLevel('Menu & offers', 'View only').getAttribute('aria-pressed')).toBe('true');
    expect(setLevel('Inventory', 'None').getAttribute('aria-pressed')).toBe('true');
  });
});
