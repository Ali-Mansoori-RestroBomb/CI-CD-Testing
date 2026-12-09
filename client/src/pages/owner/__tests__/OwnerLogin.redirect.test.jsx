/**
 * The login screen: where each role lands, and what the form will accept.
 *
 * The "Log in as" role chips are gone. They were a hint the server stopped
 * honouring — the role comes from the account — and #29 was entirely about a
 * role existing in the DB but missing from that list, so nobody could sign in
 * as one. With no list there is nothing to fall out of sync. The redirect
 * assertions below are the part of #29 worth keeping.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useNavigate: () => mockNavigate, useLocation: () => ({ search: '' }) };
});

const mockSetAuth = vi.fn();
const mockSetGroupSession = vi.fn();
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ setAuth: mockSetAuth, setGroupSession: mockSetGroupSession, user: null }),
}));

let axiosPostImpl = vi.fn();
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { post: (...args) => axiosPostImpl(...args) },
}));

import OwnerLogin from '../OwnerLogin.jsx';

const renderLogin = () =>
  render(
    <MemoryRouter initialEntries={['/login']}>
      <OwnerLogin />
    </MemoryRouter>
  );

function fillAndSubmit(identity = 'owner@test.com') {
  fireEvent.change(screen.getByLabelText('Email or phone'), { target: { value: identity } });
  // Exact, because the show/hide toggle is also labelled "…password".
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
  fireEvent.click(screen.getByRole('button', { name: /^log in$/i }));
}

beforeEach(() => {
  mockNavigate.mockClear();
  mockSetAuth.mockClear();
  mockSetGroupSession.mockClear();
});

describe('where each role lands', () => {
  const cases = [
    ['owner', '/dashboard'],
    ['manager', '/dashboard'],
    ['supervisor', '/dashboard'],
    ['kitchen', '/kitchen'],
    ['cashier', '/tables'],
    ['captain', '/captain'],
    // OwnerLayout bounces an accountant off anything else, so /dashboard would
    // have caused an immediate second redirect.
    ['accountant', '/reports/pnl'],
  ];

  it.each(cases)('sends a %s to %s', async (role, dest) => {
    axiosPostImpl = vi.fn().mockResolvedValue({ data: { user: { role, restaurantId: 'r1' } } });
    renderLogin();
    fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(dest, { replace: true }));
  });

  it('sends a chain owner to the group console', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({ data: { kind: 'group', user: { role: 'group_owner' } } });
    renderLogin();
    fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/group', { replace: true }));
    expect(mockSetGroupSession).toHaveBeenCalled();
  });

  it('ignores the onboarding phase — an owner always lands on the dashboard', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({
      data: { user: { role: 'owner' }, onboardingPhase: 'menu' },
    });
    renderLogin();
    fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true }));
    expect(mockNavigate).not.toHaveBeenCalledWith('/onboarding/menu', expect.anything());
  });
});

describe('first sign-in after an admin created the store', () => {
  it('asks for a password first, then lands on the menu step', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({
      data: { user: { role: 'owner' }, mustChangePassword: true, quickOnboardingPending: true },
    });
    renderLogin();
    fillAndSubmit();
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/set-password?next=%2Fonboarding%2Fmenu', { replace: true })
    );
  });

  it('goes straight to the menu step once the password is set', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({
      data: { user: { role: 'owner' }, mustChangePassword: false, quickOnboardingPending: true },
    });
    renderLogin();
    fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/onboarding/menu', { replace: true }));
  });
});

describe('the form itself', () => {
  it('takes a phone number, not just an email', async () => {
    // As type="email" the browser refused to submit anything without an "@",
    // so owners who signed up by phone could not get past this field.
    axiosPostImpl = vi.fn().mockResolvedValue({ data: { user: { role: 'kitchen' } } });
    renderLogin();
    const field = screen.getByLabelText('Email or phone');
    expect(field).toHaveAttribute('type', 'text');
    fillAndSubmit('9876543210');
    await waitFor(() =>
      expect(axiosPostImpl).toHaveBeenCalledWith('/auth/login', {
        email: '9876543210',
        password: 'secret123',
      })
    );
  });

  it('sends no role — the account decides it', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({ data: { user: { role: 'owner' } } });
    renderLogin();
    fillAndSubmit();
    await waitFor(() => expect(axiosPostImpl).toHaveBeenCalled());
    expect(axiosPostImpl.mock.calls[0][1]).not.toHaveProperty('role');
  });

  it('offers no way to register a restaurant', () => {
    renderLogin();
    expect(screen.queryByRole('link', { name: /new restaurant|sign up|register/i })).toBeNull();
  });

  it('keeps the forgot-password route', () => {
    renderLogin();
    expect(screen.getByRole('link', { name: /forgot password/i })).toBeInTheDocument();
  });

  it('reveals the password on request', () => {
    renderLogin();
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: /show password/i }));
    expect(input).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: /hide password/i }));
    expect(input).toHaveAttribute('type', 'password');
  });

  it('announces a failure rather than only colouring the field', async () => {
    axiosPostImpl = vi.fn().mockRejectedValue({ response: { data: { error: 'Invalid email or password' } } });
    renderLogin();
    fillAndSubmit();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Invalid email or password');
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

// The service line is the one piece of copy that changes by itself, so it is
// the one piece that can silently go wrong.
describe('the service moment', () => {
  it('names the shift the user is walking into', async () => {
    const { serviceMoment } = await import('../loginService.js');
    const at = (h) => serviceMoment(new Date(2026, 0, 1, h, 0, 0)).key;
    expect(at(7)).toBe('prep');
    expect(at(13)).toBe('lunch');
    expect(at(17)).toBe('turnover');
    expect(at(20)).toBe('dinner');
    expect(at(2)).toBe('late');
  });

  it('covers every hour of the day', async () => {
    const { serviceMoment } = await import('../loginService.js');
    for (let h = 0; h < 24; h++) {
      const m = serviceMoment(new Date(2026, 0, 1, h, 30, 0));
      expect(m.greeting).toBeTruthy();
      expect(m.line).toBeTruthy();
    }
  });
});
