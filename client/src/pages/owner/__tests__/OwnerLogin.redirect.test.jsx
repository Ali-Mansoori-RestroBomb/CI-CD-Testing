import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

// --- mocks must be hoisted above imports of the module under test ---
const mockNavigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useNavigate: () => mockNavigate, useLocation: () => ({ search: '' }) };
});

const mockSetAuth = vi.fn();
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ setAuth: mockSetAuth, user: null }),
}));

// Axios mock — will be configured per test
let axiosPostImpl = vi.fn();
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { post: (...args) => axiosPostImpl(...args) },
}));

// Stub UI components so the form renders without deep deps
vi.mock('../../../components/ui/PageLayout.jsx', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('../../../components/ui/Card.jsx', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('../../../components/ui/Alert.jsx', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('../../../components/ui/Input.jsx', () => ({
  default: ({ label, ...props }) => (
    <label>
      {label}
      <input {...props} />
    </label>
  ),
}));
vi.mock('../../../components/ui/Button.jsx', () => ({
  default: ({ children, ...props }) => <button {...props}>{children}</button>,
}));

import OwnerLogin from '../OwnerLogin.jsx';

function renderLogin() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <OwnerLogin />
    </MemoryRouter>
  );
}

function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'owner@test.com' } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'secret' } });
  fireEvent.click(screen.getByRole('button', { name: /log in/i }));
}

describe('OwnerLogin - post-login navigation', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    mockSetAuth.mockClear();
  });

  it('navigates owner with phase=identity straight to /dashboard', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({
      data: { user: { role: 'owner' }, onboardingPhase: 'identity' },
    });
    renderLogin();
    fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true });
  });

  it('navigates owner with phase=menu straight to /dashboard (not /onboarding/menu)', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({
      data: { user: { role: 'owner' }, onboardingPhase: 'menu' },
    });
    renderLogin();
    fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true });
    expect(mockNavigate).not.toHaveBeenCalledWith('/onboarding/menu', expect.anything());
  });

  it('navigates owner with phase=launchpad straight to /dashboard', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({
      data: { user: { role: 'owner' }, onboardingPhase: 'launchpad' },
    });
    renderLogin();
    fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true });
  });

  it('navigates owner with phase=live to /dashboard', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({
      data: { user: { role: 'owner' }, onboardingPhase: 'live' },
    });
    renderLogin();
    fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true });
  });

  it('kitchen role still navigates to /kitchen', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({
      data: { user: { role: 'kitchen' } },
    });
    renderLogin();
    // Switch to kitchen role tab
    fireEvent.click(screen.getByRole('button', { name: /kitchen/i }));
    fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(mockNavigate).toHaveBeenCalledWith('/kitchen', { replace: true });
  });

  it('cashier role navigates to /tables', async () => {
    axiosPostImpl = vi.fn().mockResolvedValue({
      data: { user: { role: 'cashier' } },
    });
    renderLogin();
    fireEvent.click(screen.getByRole('button', { name: /cashier/i }));
    fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(mockNavigate).toHaveBeenCalledWith('/tables', { replace: true });
  });
});

// ---------------------------------------------------------------------------
// #29 — Captain and Accountant could be CREATED on the Team page and were fully
// routed in OwnerLayout, but neither appeared in the login role chips, so there
// was no way to actually sign in as one.
// ---------------------------------------------------------------------------
describe('OwnerLogin - Captain and Accountant (#29)', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    mockSetAuth.mockClear();
  });

  it('offers Captain and Accountant as roles', () => {
    renderLogin();
    expect(screen.getByText('Captain')).toBeInTheDocument();
    expect(screen.getByText('Accountant')).toBeInTheDocument();
  });

  it('still offers the existing roles', () => {
    renderLogin();
    for (const r of ['Owner', 'Manager', 'Supervisor', 'Kitchen', 'Cashier']) {
      expect(screen.getByText(r)).toBeInTheDocument();
    }
  });

  it('sends a captain to /captain, not the owner dashboard', () => {
    axiosPostImpl = vi.fn(async () => ({ data: { user: { role: 'captain', restaurantId: 'r1' } } }));
    renderLogin();
    fillAndSubmit();
    return waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/captain', { replace: true }));
  });

  it('sends an accountant to their reports landing', () => {
    // OwnerLayout bounces accountants off any other page, so landing on
    // /dashboard would have caused an immediate redirect.
    axiosPostImpl = vi.fn(async () => ({ data: { user: { role: 'accountant', restaurantId: 'r1' } } }));
    renderLogin();
    fillAndSubmit();
    return waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/reports/pnl', { replace: true }));
  });
});

