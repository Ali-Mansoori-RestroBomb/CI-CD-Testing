import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/connect.js', () => ({
  acceptConsent: vi.fn().mockResolvedValue({ ok: true, next: '/connect/import' }),
}));
import * as connectApi from '../../../../api/connect.js';
import ConnectConsentPage from '../ConnectConsentPage.jsx';

beforeEach(() => connectApi.acceptConsent.mockClear());

function renderAt(initialPath = '/connect/consent') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/connect/consent" element={<ConnectConsentPage />} />
        <Route path="/connect/import" element={<div>IMPORT_PAGE</div>} />
      </Routes>
    </MemoryRouter>
  );
}

test('starts on DPA modal', () => {
  renderAt();
  expect(screen.getByText(/Data Processing Agreement/i)).toBeInTheDocument();
  expect(screen.getByText(/Step 1 of 2/i)).toBeInTheDocument();
});

test('after DPA accept moves to minor-attestation step', async () => {
  renderAt();
  const scroller = screen.getByTestId('dpa-scroller');
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 });
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 200 });
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 900 });
  scroller.dispatchEvent(new Event('scroll'));
  await userEvent.click(screen.getByRole('button', { name: /accept/i }));
  await waitFor(() => expect(connectApi.acceptConsent).toHaveBeenCalledWith({ type: 'dpa', version: 'v0.1' }));
  expect(screen.getByText(/One more confirmation/i)).toBeInTheDocument();
  expect(screen.getByText(/Step 2 of 2/i)).toBeInTheDocument();
});

test('after minor-attestation accept navigates to /connect/import', async () => {
  connectApi.acceptConsent.mockResolvedValueOnce({ ok: true, next: '/connect/minor-attestation' });
  connectApi.acceptConsent.mockResolvedValueOnce({ ok: true, next: '/connect/import' });
  renderAt();
  const scroller = screen.getByTestId('dpa-scroller');
  Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1000 });
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 200 });
  Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 900 });
  scroller.dispatchEvent(new Event('scroll'));
  await userEvent.click(screen.getByRole('button', { name: /accept/i }));
  await screen.findByText(/One more confirmation/i);
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(screen.getByRole('button', { name: /accept/i }));
  await waitFor(() => expect(screen.getByText('IMPORT_PAGE')).toBeInTheDocument());
});
