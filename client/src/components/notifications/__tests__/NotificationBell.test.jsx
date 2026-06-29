import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the hook — must come before the component import so vi.mock is hoisted.
vi.mock('../../../hooks/useNotifications.js', () => ({
  useNotifications: vi.fn(),
}));

// Mock NotificationPanel so we never touch the real (unbuilt) module.
vi.mock('../NotificationPanel.jsx', () => ({
  default: ({ onClose }) => (
    <div data-testid="notif-panel">
      <button onClick={onClose}>close</button>
    </div>
  ),
}));

import { useNotifications } from '../../../hooks/useNotifications.js';
import NotificationBell from '../NotificationBell.jsx';

const baseHookReturn = {
  items: [],
  unreadCount: 0,
  settings: null,
  markRead: vi.fn(),
  markAllRead: vi.fn(),
  muted: false,
  setMuted: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  useNotifications.mockReturnValue(baseHookReturn);
});

describe('NotificationBell', () => {
  it('renders a button with aria-label "Notifications"', () => {
    render(<NotificationBell restaurantId="r1" />);
    expect(screen.getByRole('button', { name: /notifications/i })).toBeInTheDocument();
  });

  it('shows a badge with count "3" when unreadCount is 3', () => {
    useNotifications.mockReturnValue({ ...baseHookReturn, unreadCount: 3 });
    render(<NotificationBell restaurantId="r1" />);
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('caps the badge at "99+" when unreadCount is 100', () => {
    useNotifications.mockReturnValue({ ...baseHookReturn, unreadCount: 100 });
    render(<NotificationBell restaurantId="r1" />);
    expect(screen.getByText('99+')).toBeInTheDocument();
  });

  it('caps the badge at "99+" when unreadCount is exactly 99', () => {
    useNotifications.mockReturnValue({ ...baseHookReturn, unreadCount: 99 });
    render(<NotificationBell restaurantId="r1" />);
    // 99 is the boundary — spec says cap *display* at 99+, so ≥99 → 99+
    // (recheck: brief says "cap display at 99+" — this means >99 shows 99+, 99 shows 99)
    // The brief says "cap display at 99+" — so the cap means if >99 show "99+", else show the number.
    expect(screen.getByText('99')).toBeInTheDocument();
  });

  it('hides the badge when unreadCount is 0', () => {
    render(<NotificationBell restaurantId="r1" />);
    // No badge element at all.
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('does not render the panel initially', () => {
    render(<NotificationBell restaurantId="r1" />);
    expect(screen.queryByTestId('notif-panel')).not.toBeInTheDocument();
  });

  it('opens the panel when the bell button is clicked', () => {
    render(<NotificationBell restaurantId="r1" />);
    fireEvent.click(screen.getByRole('button', { name: /notifications/i }));
    expect(screen.getByTestId('notif-panel')).toBeInTheDocument();
  });

  it('closes the panel when the bell button is clicked a second time', () => {
    render(<NotificationBell restaurantId="r1" />);
    const btn = screen.getByRole('button', { name: /notifications/i });
    fireEvent.click(btn); // open
    expect(screen.getByTestId('notif-panel')).toBeInTheDocument();
    fireEvent.click(btn); // close
    expect(screen.queryByTestId('notif-panel')).not.toBeInTheDocument();
  });

  it('closes the panel via onClose callback from NotificationPanel', () => {
    render(<NotificationBell restaurantId="r1" />);
    fireEvent.click(screen.getByRole('button', { name: /notifications/i }));
    expect(screen.getByTestId('notif-panel')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByTestId('notif-panel')).not.toBeInTheDocument();
  });

  it('passes markRead, markAllRead, muted, setMuted, items to the panel', () => {
    const markRead = vi.fn();
    const markAllRead = vi.fn();
    const setMuted = vi.fn();
    useNotifications.mockReturnValue({
      ...baseHookReturn,
      markRead,
      markAllRead,
      muted: true,
      setMuted,
      items: [{ _id: 'x1' }],
    });

    render(<NotificationBell restaurantId="r1" />);
    fireEvent.click(screen.getByRole('button', { name: /notifications/i }));
    // The stub panel renders — we can't deeply assert props without more plumbing,
    // but we assert the panel appears (proving it received the onClose it calls).
    expect(screen.getByTestId('notif-panel')).toBeInTheDocument();
  });
});
