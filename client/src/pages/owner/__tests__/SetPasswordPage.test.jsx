import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({ default: { post: vi.fn().mockResolvedValue({ data: { ok: true } }) } }));
import axios from '../../../api/axiosInstance.js';
import SetPasswordPage from '../SetPasswordPage.jsx';

const ui = (entry = '/set-password?next=/onboarding/menu') => render(
  <MemoryRouter initialEntries={[entry]}>
    <Routes>
      <Route path="/set-password" element={<SetPasswordPage />} />
      <Route path="/onboarding/menu" element={<p>menu step</p>} />
      <Route path="/dashboard" element={<p>dashboard</p>} />
      <Route path="*" element={<p>elsewhere</p>} />
    </Routes>
  </MemoryRouter>
);

describe('SetPasswordPage', () => {
  it('Later skips straight to next without calling the API', () => {
    ui();
    fireEvent.click(screen.getByRole('button', { name: /later/i }));
    expect(screen.getByText('menu step')).toBeTruthy();
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('refuses mismatched passwords; saves and continues when they match', async () => {
    ui();
    fireEvent.change(screen.getByLabelText(/^new password/i), { target: { value: 'a-good-pass-1' } });
    fireEvent.change(screen.getByLabelText(/confirm/i), { target: { value: 'different' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(screen.getByText(/don't match/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/confirm/i), { target: { value: 'a-good-pass-1' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(screen.getByText('menu step')).toBeTruthy());
    expect(axios.post).toHaveBeenCalledWith('/auth/owner/set-password', { newPassword: 'a-good-pass-1' });
  });

  it.each([
    ['protocol-relative', '//evil.example.com/x'],
    ['absolute URL', 'https://evil.example.com/x'],
    ['relative without slash', 'evil'],
    ['backslash trick', '/\\evil.example.com'],
  ])('ignores an unsafe next (%s) and goes to /dashboard', (_label, next) => {
    ui(`/set-password?next=${encodeURIComponent(next)}`);
    fireEvent.click(screen.getByRole('button', { name: /later/i }));
    expect(screen.getByText('dashboard')).toBeTruthy();
  });
});
