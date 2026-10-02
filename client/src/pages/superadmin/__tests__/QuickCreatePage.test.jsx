import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/quickOnboarding.js', () => ({
  quickCreate: vi.fn(),
  getQuickStatus: vi.fn().mockResolvedValue({ ownerSignedIn: false }),
  downloadQrPdfs: vi.fn(),
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { role: 'root', permissions: [] } }),
}));
import { quickCreate } from '../../../api/quickOnboarding.js';
import QuickCreatePage from '../QuickCreatePage.jsx';

const ui = () => render(<MemoryRouter><QuickCreatePage /></MemoryRouter>);

describe('QuickCreatePage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('submits the three fields and disables the button while in flight', async () => {
    let resolve;
    quickCreate.mockReturnValue(new Promise((r) => { resolve = r; }));
    ui();
    fireEvent.change(screen.getByLabelText(/restaurant name/i), { target: { value: 'Sharma Dhaba' } });
    fireEvent.change(screen.getByLabelText(/owner phone/i), { target: { value: '9876543210' } });
    fireEvent.change(screen.getByLabelText(/tables/i), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /create store/i }));
    expect(screen.getByRole('button', { name: /creating/i }).disabled).toBe(true);
    expect(quickCreate).toHaveBeenCalledWith({ restaurantName: 'Sharma Dhaba', ownerPhone: '9876543210', tableCount: 12 });
    resolve({ restaurant: { _id: 'r1', name: 'Sharma Dhaba' }, tables: { count: 12, qrPdfUrl: '/x' }, credentials: { loginUrl: 'u', loginId: '9876543210', password: 'tamo-rike-basu-42', shownOnce: true } });
    await waitFor(() => expect(screen.getByText('tamo-rike-basu-42')).toBeTruthy());
  });

  it('OWNER_PHONE_TAKEN opens the optional section and shows the message', async () => {
    quickCreate.mockRejectedValue({ response: { status: 409, data: { code: 'OWNER_PHONE_TAKEN', error: 'This number already has a store — add an email to use as the login for this one.' } } });
    ui();
    fireEvent.change(screen.getByLabelText(/restaurant name/i), { target: { value: 'Two' } });
    fireEvent.change(screen.getByLabelText(/owner phone/i), { target: { value: '9876543210' } });
    fireEvent.click(screen.getByRole('button', { name: /create store/i }));
    await waitFor(() => expect(screen.getByLabelText(/owner email/i)).toBeTruthy());
    expect(screen.getByText(/already has a store/i)).toBeTruthy();
  });
});
