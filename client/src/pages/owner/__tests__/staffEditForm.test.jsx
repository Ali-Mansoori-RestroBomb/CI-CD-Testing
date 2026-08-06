// Editing a team member: name, role, password reset.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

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

const setup = (member = MEMBER) => {
  const onSaved = vi.fn();
  render(
    <StaffEditForm restaurantId="r1" member={member} roleOptions={ROLES}
      onSaved={onSaved} onCancel={() => {}} />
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

    expect(axios.patch).toHaveBeenCalledWith('/restaurants/r1/staff/m1',
      { name: 'Meena N', role: 'captain' });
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
});
