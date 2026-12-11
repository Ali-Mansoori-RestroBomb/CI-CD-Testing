/**
 * #102 — "Mark all read" and the mute toggle do nothing, and the unread count
 * never clears.
 *
 * OwnerLayout renders the SAME bell element in two slots (the desktop
 * header/sidebar and the mobile app bar). Both are always mounted — one of them
 * is only CSS-hidden (`md:hidden` / `hidden md:flex`) — and both share one
 * controlled `open` state. So when the panel opens, TWO NotificationPanels
 * mount, and each installs its own document-level click-outside listener.
 *
 * A click inside the visible panel is OUTSIDE the hidden one, so the hidden
 * panel's listener closes the panel on `mousedown` — before `click` fires. The
 * button unmounts mid-gesture and its onClick never runs.
 */
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../hooks/useNotifications.js', () => ({
  useNotifications: vi.fn(() => ({})),
}));

import NotificationBell from '../NotificationBell.jsx';

const markAllRead = vi.fn();
const setMuted = vi.fn();

/** Mirrors OwnerLayout: one bell element, two mounted slots, one open state. */
function TwoSlotLayout() {
  const [open, setOpen] = useState(false);
  const bell = (
    <NotificationBell
      restaurantId="r1"
      items={[]}
      unreadCount={5}
      settings={null}
      markRead={vi.fn()}
      markAllRead={markAllRead}
      muted={false}
      setMuted={setMuted}
      open={open}
      onOpenChange={setOpen}
    />
  );
  return (
    <MemoryRouter>
      {/* desktop slot — hidden on mobile, but always mounted */}
      <div className="hidden md:flex">{bell}</div>
      {/* mobile app bar — hidden on desktop, but always mounted */}
      <div className="md:hidden">{bell}</div>
    </MemoryRouter>
  );
}

beforeEach(() => vi.clearAllMocks());

describe('#102 notification panel with the bell mounted in two slots', () => {
  it('runs markAllRead when "Mark all read" is clicked', () => {
    render(<TwoSlotLayout />);
    fireEvent.click(screen.getAllByRole('button', { name: /^notifications$/i })[0]);
    const buttons = screen.getAllByRole('button', { name: /mark all read/i });
    expect(buttons.length).toBeGreaterThan(0);
    fireEvent.mouseDown(buttons[0]);
    fireEvent.click(buttons[0]);
    expect(markAllRead).toHaveBeenCalled();
  });

  it('runs setMuted when the mute toggle is clicked', () => {
    render(<TwoSlotLayout />);
    fireEvent.click(screen.getAllByRole('button', { name: /^notifications$/i })[0]);
    const mute = screen.getAllByRole('button', { name: /mute notifications/i })[0];
    fireEvent.mouseDown(mute);
    fireEvent.click(mute);
    expect(setMuted).toHaveBeenCalled();
  });

  it('keeps the panel open when clicking inside it', () => {
    render(<TwoSlotLayout />);
    fireEvent.click(screen.getAllByRole('button', { name: /^notifications$/i })[0]);
    const panel = screen.getAllByRole('dialog', { name: /notifications/i })[0];
    fireEvent.mouseDown(panel);
    expect(screen.queryAllByRole('dialog', { name: /notifications/i }).length).toBeGreaterThan(0);
  });
});
