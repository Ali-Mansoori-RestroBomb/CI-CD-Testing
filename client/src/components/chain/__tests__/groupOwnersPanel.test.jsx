import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/group.js', () => ({
  createGroupOwner: vi.fn(), updateGroupOwner: vi.fn(), deactivateGroupOwner: vi.fn(),
  reactivateGroupOwner: vi.fn(), resetGroupOwnerPassword: vi.fn(),
}));
import * as api from '../../../api/group.js';
import GroupOwnersPanel from '../GroupOwnersPanel.jsx';

const owners = [
  { _id: 'o1', name: 'Asha', title: 'Owner', email: 'asha@x.com', isActive: true },
  { _id: 'o2', name: 'Bala', title: 'Co-founder', phone: '9876500011', isActive: false },
];

describe('GroupOwnersPanel', () => {
  beforeEach(() => vi.clearAllMocks());

  test('lists owners with per-row actions', () => {
    render(<GroupOwnersPanel groupId="g1" owners={owners} onChanged={() => {}} />);
    expect(screen.getByText('Asha')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deactivate Asha' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reactivate Bala' })).toBeTruthy();
  });

  test('shows the LAST_OWNER message when deactivation is refused', async () => {
    api.deactivateGroupOwner.mockRejectedValue({ response: { status: 409, data: { code: 'LAST_OWNER', error: 'server text' } } });
    render(<GroupOwnersPanel groupId="g1" owners={[owners[0]]} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate Asha' }));
    await waitFor(() => expect(screen.getByText('A chain needs at least one active owner. Add another owner first, or deactivate the chain.')).toBeTruthy());
  });

  test('adds an owner and refreshes', async () => {
    api.createGroupOwner.mockResolvedValue({ owner: { _id: 'o3' } });
    const onChanged = vi.fn();
    render(<GroupOwnersPanel groupId="g1" owners={owners} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add owner' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Chitra' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'chitra@x.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create owner' }));
    await waitFor(() => expect(api.createGroupOwner).toHaveBeenCalledWith('g1', { name: 'Chitra', email: 'chitra@x.com', phone: '', title: '', password: 'secret123' }));
    expect(onChanged).toHaveBeenCalled();
  });

  test('resets one owner\'s password', async () => {
    api.resetGroupOwnerPassword.mockResolvedValue({ ok: true });
    render(<GroupOwnersPanel groupId="g1" owners={[owners[0]]} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset password for Asha' }));
    fireEvent.change(screen.getByLabelText('New password for Asha'), { target: { value: 'brand-new-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password for Asha' }));
    await waitFor(() => expect(api.resetGroupOwnerPassword).toHaveBeenCalledWith('g1', 'o1', 'brand-new-1'));
    expect(screen.getByText('Password reset. Their other sessions were signed out.')).toBeTruthy();
  });
});
