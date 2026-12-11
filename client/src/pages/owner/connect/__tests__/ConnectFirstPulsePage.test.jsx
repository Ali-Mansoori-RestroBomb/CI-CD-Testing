import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../../../../api/connect.js', () => ({
  getFirstPulse: vi.fn(),
}));
import * as api from '../../../../api/connect.js';
import ConnectFirstPulsePage from '../ConnectFirstPulsePage.jsx';

beforeEach(() => api.getFirstPulse.mockReset());

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/connect/first-pulse']}>
      <Routes>
        <Route path="/connect/first-pulse" element={<ConnectFirstPulsePage />} />
        <Route path="/dashboard" element={<div>DASHBOARD</div>} />
      </Routes>
    </MemoryRouter>
  );
}

test('renders pulse stats after fetch', async () => {
  api.getFirstPulse.mockResolvedValue({
    revenueTotal: 1234567,
    orderCount: 5000,
    daysCovered: 730,
    topItem: { name: 'Paneer Tikka', count: 1200 },
    busiestDay: 'Saturday',
    busiestHour: 20,
    forecast: null,
  });
  renderPage();
  await waitFor(() => expect(screen.getByText(/Paneer Tikka/)).toBeInTheDocument());
  expect(screen.getByText(/₹12,34,567/)).toBeInTheDocument();
  expect(screen.getByText(/5,000 orders/)).toBeInTheDocument();
  expect(screen.getByText(/Saturday/)).toBeInTheDocument();
  expect(screen.getByText(/8:00\s*PM/i)).toBeInTheDocument();
});

test('"Open your dashboard" navigates to /dashboard', async () => {
  api.getFirstPulse.mockResolvedValue({
    revenueTotal: 0, orderCount: 0, daysCovered: 0,
    topItem: null, busiestDay: null, busiestHour: null, forecast: null,
  });
  renderPage();
  await waitFor(() => expect(api.getFirstPulse).toHaveBeenCalled());
  await userEvent.click(screen.getByRole('link', { name: /Open your dashboard/i }));
  await waitFor(() => expect(screen.getByText('DASHBOARD')).toBeInTheDocument());
});

test('shows loading state initially', () => {
  api.getFirstPulse.mockReturnValue(new Promise(() => {}));
  renderPage();
  expect(screen.getByText(/Looking at your last/i)).toBeInTheDocument();
});

test('shows fallback message on fetch error', async () => {
  api.getFirstPulse.mockRejectedValue(new Error('boom'));
  renderPage();
  await waitFor(() => expect(screen.getByText(/Could not load your first Pulse/i)).toBeInTheDocument());
});
