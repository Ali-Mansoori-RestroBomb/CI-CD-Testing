// The Access panel opens where the owner is looking (#28).
//
// First cut rendered it after the whole staff.map(), so it always landed at the
// FOOT of the table. On a nine-person team that is below the fold — clicking
// Access looked like nothing happening at all.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

/** The level button for one area, e.g. setLevel('Inventory', 'Choose'). */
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

  it('offers None / Choose / Full for each area', () => {
    render(<PanelInRow />);
    const group = screen.getByRole('group', { name: /Orders & tables access level/i });
    expect(within(group).getByRole('button', { name: 'None' })).toBeTruthy();
    expect(within(group).getByRole('button', { name: 'Choose' })).toBeTruthy();
    expect(within(group).getByRole('button', { name: 'Full' })).toBeTruthy();
  });

  it('PRE-SELECTS what the role can already do, not a row of Nones', () => {
    // A captain reaches several things inside Orders — the room-service queue,
    // plus order taking and the spot map since the role was widened on
    // 2026-08-08. The area lands on Choose with those ticked. Showing None
    // would claim they can do nothing, which is false.
    render(<PanelInRow />);
    expect(setLevel('Orders & tables', 'Choose').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByLabelText(/Room service/i).checked).toBe(true);
    expect(screen.getByLabelText(/^Tables & spot map$/i).checked).toBe(true);
    expect(screen.getByText(/Matches the captain role/i)).toBeTruthy();
  });

  it('still shows a feature the captain does NOT have as unticked', () => {
    // The panel must keep discriminating — widening the role is not the same as
    // ticking everything, or the pre-selection stops meaning anything.
    render(<PanelInRow />);
    fireEvent.click(setLevel('Cash & expenses', 'Choose'));
    expect(screen.getByLabelText(/^Expenses$/i).checked).toBe(false);
  });

  it('shows areas the role genuinely cannot reach as None', () => {
    render(<PanelInRow />);
    expect(setLevel('Inventory', 'None').getAttribute('aria-pressed')).toBe('true');
  });

  it('lists the individual features inside an area', () => {
    // "Guests & marketing" bundles six separate things; one switch for all of
    // them is not access control.
    render(<PanelInRow />);
    fireEvent.click(setLevel('Guests & marketing', 'Choose'));
    for (const f of [/Customers/, /Reviews/, /Complaints/, /Marketing campaigns/, /WhatsApp/, /Riders/]) {
      expect(screen.getByLabelText(f)).toBeTruthy();
    }
  });

  it('grants one feature without the rest of its area', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow />);
    fireEvent.click(setLevel('Guests & marketing', 'Choose'));
    fireEvent.click(screen.getByLabelText(/Reviews/));
    fireEvent.click(screen.getByRole('button', { name: /save access/i }));

    const sent = axios.patch.mock.calls[0][1].permissions;
    expect(sent).toContain('guests:reviews');
    expect(sent).not.toContain('guests:customers');
  });

  it('says the access is different once the owner changes something', () => {
    render(<PanelInRow />);
    fireEvent.click(setLevel('Inventory', 'Full'));
    expect(screen.getByText(/Different from their role/i)).toBeTruthy();
  });

  it('warns that saving signs the member out', async () => {
    render(<PanelInRow />);
    fireEvent.click(setLevel('Inventory', 'Full'));
    expect(screen.getByText(/signs them out/i)).toBeTruthy();
  });

  it('sends the role default plus whatever changed', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow />);
    fireEvent.click(setLevel('Inventory', 'Full'));
    fireEvent.click(screen.getByRole('button', { name: /save access/i }));

    const sent = axios.patch.mock.calls[0][1].permissions;
    expect(sent).toContain('inventory');
    // The role's own access rides along, so saving cannot silently strip it.
    expect(sent).toContain('orders:room-service');
  });

  it('Choose sends the :view key, so they can at least open the area', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow />);
    fireEvent.click(setLevel('Orders & tables', 'Choose'));
    fireEvent.click(screen.getByRole('button', { name: /save access/i }));

    expect(axios.patch.mock.calls[0][1].permissions).toContain('orders:view');
  });

  it('individual powers appear ONLY under Choose', () => {
    // On Full they would be meaningless; on None, misleading. A captain starts
    // on Choose (room service), so check with an area they cannot reach.
    render(<PanelInRow />);
    expect(screen.queryByLabelText(/Record stock counts/i)).toBeNull();
    fireEvent.click(setLevel('Inventory', 'Choose'));
    expect(screen.getByLabelText(/Record stock counts/i)).toBeTruthy();
    fireEvent.click(setLevel('Inventory', 'Full'));
    expect(screen.queryByLabelText(/Record stock counts/i)).toBeNull();
  });

  it('adds one write power on top of Choose', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow />);
    fireEvent.click(setLevel('Orders & tables', 'Choose'));
    fireEvent.click(screen.getByLabelText(/Settle bills/i));
    fireEvent.click(screen.getByRole('button', { name: /save access/i }));

    // Asserted by membership, not by an exact array: the captain preset now
    // pre-ticks several order features, and pinning the whole list would make
    // this test fail every time the role matrix legitimately changes.
    const sent = axios.patch.mock.calls[0][1].permissions;
    expect(axios.patch.mock.calls[0][0]).toBe('/restaurants/r1/staff/m1/permissions');
    expect(sent).toContain('orders:view');
    expect(sent).toContain('orders:settle');
  });

  it('switching a module to None clears its extras', async () => {
    // Otherwise a stale "orders:settle" would survive with no view access.
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow />);
    fireEvent.click(setLevel('Orders & tables', 'Choose'));
    fireEvent.click(screen.getByLabelText(/Settle bills/i));
    fireEvent.click(setLevel('Orders & tables', 'None'));
    fireEvent.click(screen.getByRole('button', { name: /save access/i }));

    const sent = axios.patch.mock.calls[0][1].permissions;
    expect(sent.some((p) => p.startsWith('orders'))).toBe(false);
  });

  it('offers a reset only to a member who has an override', () => {
    const { unmount } = render(<PanelInRow />);
    expect(screen.queryByRole('button', { name: /reset to/i })).toBeNull();
    unmount();

    render(<PanelInRow member={{ ...MEMBER, permissions: ['orders'] }} />);
    expect(screen.getByRole('button', { name: /reset to captain default/i })).toBeTruthy();
  });

  it('restoring sends null, not an empty array', async () => {
    // [] would be ambiguous with "ticked nothing"; null is unmistakably
    // "no restriction".
    const axios = (await import('../../../api/axiosInstance.js')).default;
    render(<PanelInRow member={{ ...MEMBER, permissions: ['orders'] }} />);
    fireEvent.click(screen.getByRole('button', { name: /reset to/i }));

    expect(axios.patch).toHaveBeenCalledWith(
      '/restaurants/r1/staff/m1/permissions',
      { permissions: null }
    );
  });

  it('an existing override wins over the role default', () => {
    render(<PanelInRow member={{ ...MEMBER, permissions: ['orders', 'menu:view'] }} />);
    expect(setLevel('Orders & tables', 'Full').getAttribute('aria-pressed')).toBe('true');
    expect(setLevel('Menu & offers', 'Choose').getAttribute('aria-pressed')).toBe('true');
    expect(setLevel('Inventory', 'None').getAttribute('aria-pressed')).toBe('true');
  });
});
