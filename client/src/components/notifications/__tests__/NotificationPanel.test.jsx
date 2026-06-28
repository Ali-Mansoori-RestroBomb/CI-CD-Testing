import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

// Mock react-router-dom's useNavigate before importing the component.
const mockNavigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useNavigate: () => mockNavigate };
});

import NotificationPanel from '../NotificationPanel.jsx';

const now = new Date();
const twoMinAgo = new Date(now.getTime() - 2 * 60 * 1000).toISOString();
const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();

const sampleItems = [
  {
    _id: 'n1',
    title: 'Low stock alert',
    body: 'Tomatoes are running low.',
    severity: 'high',
    createdAt: twoMinAgo,
    read: false,
    deepLink: '/inventory',
  },
  {
    _id: 'n2',
    title: 'Order received',
    body: 'Table 4 placed an order.',
    severity: 'info',
    createdAt: threeDaysAgo,
    read: true,
    deepLink: null,
  },
  {
    _id: 'n3',
    title: 'Warning: printer offline',
    body: 'No print agent connected.',
    severity: 'warning',
    createdAt: twoMinAgo,
    read: false,
    deepLink: '/settings/printers',
  },
];

function renderPanel(overrides = {}) {
  const props = {
    items: sampleItems,
    markRead: vi.fn(),
    markAllRead: vi.fn(),
    muted: false,
    setMuted: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  const result = render(
    <MemoryRouter>
      <NotificationPanel {...props} />
    </MemoryRouter>
  );
  return { ...result, props };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('NotificationPanel', () => {
  it('renders a "Notifications" heading', () => {
    renderPanel();
    expect(screen.getByText('Notifications')).toBeInTheDocument();
  });

  it('renders all item titles', () => {
    renderPanel();
    expect(screen.getByText('Low stock alert')).toBeInTheDocument();
    expect(screen.getByText('Order received')).toBeInTheDocument();
    expect(screen.getByText('Warning: printer offline')).toBeInTheDocument();
  });

  it('renders item bodies', () => {
    renderPanel();
    expect(screen.getByText('Tomatoes are running low.')).toBeInTheDocument();
  });

  it('renders a relative time for each item', () => {
    renderPanel();
    // "2 min ago" for twoMinAgo items, "3 d ago" for threeDaysAgo
    const minAgoElements = screen.getAllByText(/min ago/i);
    expect(minAgoElements.length).toBeGreaterThanOrEqual(1);
  });

  it('clicking an item with a deepLink calls markRead and navigates', () => {
    const { props } = renderPanel();
    // Click the "Low stock alert" item (n1, deepLink: '/inventory')
    fireEvent.click(screen.getByText('Low stock alert'));
    expect(props.markRead).toHaveBeenCalledWith('n1');
    expect(mockNavigate).toHaveBeenCalledWith('/inventory');
  });

  it('clicking an item without a deepLink calls markRead but does not navigate', () => {
    const { props } = renderPanel();
    fireEvent.click(screen.getByText('Order received'));
    expect(props.markRead).toHaveBeenCalledWith('n2');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('clicking "Mark all read" calls markAllRead', () => {
    const { props } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: /mark all read/i }));
    expect(props.markAllRead).toHaveBeenCalledTimes(1);
  });

  it('mute toggle calls setMuted with toggled value when muted=false', () => {
    const { props } = renderPanel({ muted: false });
    fireEvent.click(screen.getByRole('button', { name: /mute notifications/i }));
    expect(props.setMuted).toHaveBeenCalledWith(true);
  });

  it('mute toggle calls setMuted with toggled value when muted=true', () => {
    const { props } = renderPanel({ muted: true });
    fireEvent.click(screen.getByRole('button', { name: /unmute notifications/i }));
    expect(props.setMuted).toHaveBeenCalledWith(false);
  });

  it('shows "No notifications" when items is empty', () => {
    renderPanel({ items: [] });
    expect(screen.getByText('No notifications')).toBeInTheDocument();
  });

  it('clicking an item with a deepLink calls onClose', () => {
    const { props } = renderPanel();
    fireEvent.click(screen.getByText('Low stock alert'));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('applies unread highlight class to unread items', () => {
    renderPanel();
    // n1 is unread, n2 is read — check that n1 row has different styling
    // We can check the container has bg-blue-50 by test-id or role
    const listItems = screen.getAllByRole('listitem');
    // First and third items are unread
    expect(listItems[0].className).toMatch(/bg-blue-50/);
    expect(listItems[1].className).not.toMatch(/bg-blue-50/);
  });
});
