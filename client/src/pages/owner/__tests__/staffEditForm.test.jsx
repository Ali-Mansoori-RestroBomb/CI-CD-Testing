// Editing a team member: name, role, password reset.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { patch: vi.fn(() => Promise.resolve({ data: {} })) },
}));

import StaffEditForm from '../../../components/owner/StaffEditForm.jsx';

const MEMBER = { _id: 'm1', name: 'Meena Nair', email: 'meena@demo.com', role: 'captain' };
const ROLES = [
  { value: 'manager', label: 'Manager' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'captain', label: 'Captain' },
];

const CUSTOM = [{ _id: 'cr1', name: 'Floor Captain', baseRole: 'supervisor' }];

const setup = (member = MEMBER, customRoles = CUSTOM) => {
  const onSaved = vi.fn();
  render(
    <StaffEditForm restaurantId="r1" member={member} roleOptions={ROLES}
      customRoles={customRoles} onSaved={onSaved} onCancel={() => {}} />
  );
  return { onSaved };
};

describe('StaffEditForm', () => {
  beforeEach(() => vi.clearAllMocks());

  it('pre-fills the current name and role', () => {
    setup();
    expect(screen.getByLabelText('Name').value).toBe('Meena Nair');
    expect(screen.getByLabelText('Role').value).toBe('captain');
  });

  it('does NOT allow editing the email', () => {
    // It is the login identity — changing it silently would lock the member out
    // with no indication of which address now works.
    setup();
    expect(screen.queryByLabelText(/^email$/i)).toBeNull();
    expect(screen.getByText(/Email cannot be changed/i)).toBeTruthy();
  });

  it('saves a rename', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    setup();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Meena N' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    // customRoleId: null clears any preset link; permissions: null means
    // "follow the role", i.e. no override stored.
    expect(axios.patch).toHaveBeenCalledWith('/restaurants/r1/staff/m1',
      { name: 'Meena N', role: 'captain', customRoleId: null, permissions: null });
  });

  it('omits the password when left blank, rather than sending an empty one', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    setup();
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(axios.patch.mock.calls[0][1]).not.toHaveProperty('password');
  });

  it('sends a password when one is typed', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    setup();
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'newpassword123' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(axios.patch.mock.calls[0][1].password).toBe('newpassword123');
  });

  it('refuses a short password before it reaches the server', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    setup();
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    expect(axios.patch).not.toHaveBeenCalled();
    expect(screen.getByText(/at least 8 characters/i)).toBeTruthy();
  });

  it('warns that a role change signs the member out', () => {
    setup();
    expect(screen.queryByText(/signs them out/i)).toBeNull();
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'supervisor' } });
    expect(screen.getByText(/signs them out/i)).toBeTruthy();
  });

  it('does not warn for a plain rename — nobody needs signing out for that', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } });
    expect(screen.queryByText(/signs them out/i)).toBeNull();
  });

  it('offers custom roles alongside the built-in ones', () => {
    setup();
    const select = screen.getByLabelText('Role');
    expect(within(select).getByRole('option', { name: 'Floor Captain' })).toBeTruthy();
    expect(within(select).getByRole('option', { name: 'Manager' })).toBeTruthy();
  });

  it('picking a custom role sends its id and NOT a plain role', async () => {
    // The preset dictates the base role server-side; sending both would be
    // two sources of truth for the same thing.
    const axios = (await import('../../../api/axiosInstance.js')).default;
    setup();
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'custom:cr1' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    const body = axios.patch.mock.calls[0][1];
    expect(body.customRoleId).toBe('cr1');
    expect(body).not.toHaveProperty('role');
  });

  it('switching a member OFF a preset clears the link', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    setup({ ...MEMBER, customRoleId: 'cr1' });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'supervisor' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    const body = axios.patch.mock.calls[0][1];
    expect(body.customRoleId).toBeNull();
    expect(body.role).toBe('supervisor');
  });

  it('warns that moving onto a custom role signs the member out', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'custom:cr1' } });
    expect(screen.getByText(/signs them out/i)).toBeTruthy();
  });

  it('shows no custom group when none exist', () => {
    setup(MEMBER, []);
    expect(screen.queryByRole('option', { name: 'Floor Captain' })).toBeNull();
  });

  it('shows the role\'s access, already selected', () => {
    // Picking a role must SHOW what it grants — a blank grid would imply the
    // member can do nothing, which is what the old panel wrongly implied.
    setup();
    expect(screen.getByText(/standard for captain/i)).toBeTruthy();
  });

  it('reseeds the grid when the role changes', () => {
    // Keeping the old role's ticks would carry access across a demotion.
    setup();
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'supervisor' } });
    expect(screen.getByText(/standard for supervisor/i)).toBeTruthy();
  });

  it('sends permissions: null when the access is untouched', async () => {
    // No override stored, so the member simply follows their role.
    const axios = (await import('../../../api/axiosInstance.js')).default;
    setup();
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(axios.patch.mock.calls[0][1].permissions).toBeNull();
  });

  it('sends the array once the owner customises it', async () => {
    const axios = (await import('../../../api/axiosInstance.js')).default;
    setup();
    fireEvent.click(within(
      screen.getByRole('group', { name: /Inventory access level/i })
    ).getByRole('button', { name: 'Full' }));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    const sent = axios.patch.mock.calls[0][1].permissions;
    expect(Array.isArray(sent)).toBe(true);
    expect(sent).toContain('inventory');
    expect(screen.queryByText(/customised for this person/i)).toBeTruthy();
  });

  it('hides the access grid when a custom role is chosen — the role owns it', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'custom:cr1' } });
    expect(screen.queryByRole('group', { name: /Inventory access level/i })).toBeNull();
  });
});
