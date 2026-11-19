import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../../../api/quickOnboarding.js', () => ({
  resetOwnerPassword: vi.fn(),
  getQuickStatus: vi.fn().mockResolvedValue({}),
  downloadQrPdfs: vi.fn(),
}));
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { role: 'root', permissions: [] } }),
}));
import { resetOwnerPassword } from '../../../../api/quickOnboarding.js';
import ResetOwnerPasswordButton from '../ResetOwnerPasswordButton.jsx';

const result = {
  restaurant: { _id: 'r1', name: 'Sharma Dhaba', slug: 'sharma' },
  tables: { count: 2, qrPdfUrl: '/api/v1/superadmin/restaurants/r1/table-qrs.pdf' },
  credentials: { loginUrl: 'https://app.x/login?u=9876543210', loginId: '9876543210', password: 'nova-lite-kame-17', shownOnce: true },
};
const ui = () => render(<MemoryRouter><ResetOwnerPasswordButton restaurantId="r1" /></MemoryRouter>);

describe('ResetOwnerPasswordButton', () => {
  afterEach(() => { vi.restoreAllMocks(); resetOwnerPassword.mockReset(); });

  it('does nothing when the confirm is cancelled', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    ui();
    fireEvent.click(screen.getByRole('button', { name: /reset owner password/i }));
    expect(resetOwnerPassword).not.toHaveBeenCalled();
  });

  it('on confirm, resets and shows the one-time credentials card', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    resetOwnerPassword.mockResolvedValue(result);
    ui();
    fireEvent.click(screen.getByRole('button', { name: /reset owner password/i }));
    await waitFor(() => expect(screen.getByText('nova-lite-kame-17')).toBeTruthy());
    expect(resetOwnerPassword).toHaveBeenCalledWith('r1');
    expect(screen.getByText(/won't be shown again/i)).toBeTruthy();
  });

  it('shows the server error', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    resetOwnerPassword.mockRejectedValue({ response: { data: { error: 'Insufficient permissions' } } });
    ui();
    fireEvent.click(screen.getByRole('button', { name: /reset owner password/i }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/insufficient permissions/i));
  });
});
