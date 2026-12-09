import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/connect.js', () => ({
  acceptConsent: vi.fn().mockResolvedValue({ ok: true, next: '/connect/import' }),
  getDpaText: vi.fn().mockResolvedValue('REAL DPA BODY — this is the full legal agreement text.'),
}));
import * as connectApi from '../../../../api/connect.js';
import ConnectConsentPage from '../ConnectConsentPage.jsx';

beforeEach(() => {
  connectApi.acceptConsent.mockClear();
  connectApi.getDpaText.mockClear();
  connectApi.getDpaText.mockResolvedValue('REAL DPA BODY — this is the full legal agreement text.');
});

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

test('starts on DPA modal', async () => {
  renderAt();
  // Wait for DPA text to be fetched and rendered
  await waitFor(() => expect(screen.getByText(/Data Processing Agreement/i)).toBeInTheDocument());
  expect(screen.getByText(/Step 1 of 2/i)).toBeInTheDocument();
});

test('shows loading state while DPA is fetching', () => {
  // Make getDpaText never resolve during this test
  connectApi.getDpaText.mockImplementation(() => new Promise(() => {}));
  renderAt();
  // Should see a loading placeholder, not the real text
  expect(screen.getByText(/Loading agreement/i)).toBeInTheDocument();
  // DPA modal footer (Accept) should not be visible while loading
  expect(screen.queryByRole('button', { name: /accept/i })).not.toBeInTheDocument();
});

test('DPA modal shows fetched text not the old placeholder', async () => {
  renderAt();
  await waitFor(() => expect(screen.getByText(/REAL DPA BODY/i)).toBeInTheDocument());
  // Old hardcoded placeholder text must be gone
  expect(screen.queryByText(/Loading the DPA text from/i)).not.toBeInTheDocument();
});

test('when getDpaText fails, shows error message and Accept stays disabled', async () => {
  connectApi.getDpaText.mockRejectedValue(new Error('network error'));
  renderAt();
  await waitFor(() => expect(screen.getByText(/could not load/i)).toBeInTheDocument());
  // Accept button should not be present (DpaModal not rendered on error)
  expect(screen.queryByRole('button', { name: /accept/i })).not.toBeInTheDocument();
});

test('after DPA accept moves to minor-attestation step', async () => {
  renderAt();
  // Wait for the DPA to load
  await waitFor(() => screen.getByTestId('dpa-scroller'));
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
  await waitFor(() => screen.getByTestId('dpa-scroller'));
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
