import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
const getCurrentShift = vi.fn();
vi.mock('../../api/cashRegister.js', () => ({ getCurrentShift: (...a) => getCurrentShift(...a) }));

import CashDrawerReminderModal from '../CashDrawerReminderModal.jsx';

// shiftReports granted via featureOverrides; no operatingHours => always "open".
const restaurant = {
  _id: 'r1', name: 'Cafe', settings: { cashRegister: { remindersEnabled: true } },
  plan: { tier: 'starter', isActive: true, featureOverrides: { shiftReports: true } },
};

beforeEach(() => {
  localStorage.clear();
  getCurrentShift.mockReset();
});

describe('CashDrawerReminderModal', () => {
  it('shows the OPEN popup when the outlet is open with no drawer running', async () => {
    getCurrentShift.mockResolvedValue({ data: { open: false } });
    render(<CashDrawerReminderModal restaurant={restaurant} userRole="owner" />);
    await waitFor(() => expect(screen.getByText(/Open your cash register/i)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Open drawer/i })).toBeInTheDocument();
  });

  it('shows the CLOSE popup when a drawer was left open past its business day', async () => {
    // Drawer opened 2 days ago → rolled over → close reminder even while "open".
    getCurrentShift.mockResolvedValue({ data: { open: true, openedAt: new Date(Date.now() - 2 * 864e5).toISOString() } });
    render(<CashDrawerReminderModal restaurant={restaurant} userRole="cashier" />);
    await waitFor(() => expect(screen.getByText(/Close your cash register/i)).toBeInTheDocument());
  });

  it('renders nothing for a non-register role (kitchen)', async () => {
    getCurrentShift.mockResolvedValue({ data: { open: false } });
    const { container } = render(<CashDrawerReminderModal restaurant={restaurant} userRole="kitchen" />);
    await new Promise((r) => setTimeout(r, 30));
    expect(container).toBeEmptyDOMElement();
    expect(getCurrentShift).not.toHaveBeenCalled();
  });

  it('renders nothing once dismissed for the day', async () => {
    localStorage.setItem(`cashDrawerReminder:r1:${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}:open`, '1');
    getCurrentShift.mockResolvedValue({ data: { open: false } });
    render(<CashDrawerReminderModal restaurant={restaurant} userRole="owner" />);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(/Open your cash register/i)).not.toBeInTheDocument();
  });
});
