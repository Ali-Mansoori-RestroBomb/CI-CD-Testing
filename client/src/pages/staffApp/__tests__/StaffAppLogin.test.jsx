import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { api } = vi.hoisted(() => ({ api: { login: vi.fn() } }));
vi.mock('../../../api/staffApp.js', async (orig) => ({ ...(await orig()), login: api.login }));

import StaffAppLogin from '../StaffAppLogin.jsx';

beforeEach(() => vi.resetAllMocks());

describe('StaffAppLogin', () => {
  test('posts the credentials and tells the app it is signed in', async () => {
    api.login.mockResolvedValue({ user: { restaurantId: 'r1' } });
    const onSignedIn = vi.fn();
    render(<StaffAppLogin onSignedIn={onSignedIn} />);
    await userEvent.type(screen.getByLabelText(/email or phone/i), 'asha@x.com');
    await userEvent.type(screen.getByLabelText(/password/i), 'pw');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalled());
    expect(api.login).toHaveBeenCalledWith({ identifier: 'asha@x.com', password: 'pw' });
  });

  test('an owner is refused with the server copy, verbatim', async () => {
    api.login.mockRejectedValue({ response: { status: 403, data: { error: 'This app is for team members — use the dashboard' } } });
    render(<StaffAppLogin onSignedIn={vi.fn()} />);
    await userEvent.type(screen.getByLabelText(/email or phone/i), 'o@x.com');
    await userEvent.type(screen.getByLabelText(/password/i), 'pw');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('This app is for team members — use the dashboard')).toBeInTheDocument();
  });
});
