/**
 * Settings → Upsell: one main switch, then one switch per place (customer app,
 * kiosk, Fast POS, Flash POS) that only counts while the main one is on.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const patch = vi.fn().mockResolvedValue({});
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: [] }), patch: (...a) => patch(...a) },
}));

import UpsellSection from '../sections/UpsellSection.jsx';

const renderWith = (upsell) => render(
  <MemoryRouter>
    <UpsellSection restaurant={{ _id: 'r1', settings: { upsell } }} refetch={vi.fn()} notify={vi.fn()} />
  </MemoryRouter>,
);

beforeEach(() => patch.mockClear());

describe('UpsellSection — main + per-place switches', () => {
  it('main off: place switches are disabled and shown off', () => {
    renderWith({ enabled: false });
    for (const name of [/customer qr app/i, /kiosk/i, /^fast pos$/i, /flash and super flash pos/i]) {
      const sw = screen.getByRole('switch', { name });
      expect(sw).toBeDisabled();
      expect(sw).toHaveAttribute('aria-checked', 'false');
    }
  });

  it('main on: places reflect saved values; switching one off saves the full set', async () => {
    const user = userEvent.setup();
    renderWith({ enabled: true, surfaces: { kiosk: false } });
    expect(screen.getByRole('switch', { name: /kiosk/i })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: /customer qr app/i })).toHaveAttribute('aria-checked', 'true');

    await user.click(screen.getByRole('switch', { name: /flash and super flash pos/i }));
    await user.click(screen.getByRole('button', { name: /save upsell settings/i }));

    await waitFor(() => expect(patch).toHaveBeenCalled());
    const sent = patch.mock.calls[0][1].settings.upsell;
    expect(sent.enabled).toBe(true);
    expect(sent.surfaces).toEqual({ pwa: true, kiosk: false, fastPos: true, flashPos: false });
  });

  it('switching the main switch off saves enabled: false', async () => {
    const user = userEvent.setup();
    renderWith({ enabled: true });
    await user.click(screen.getByRole('switch', { name: /upsell suggestions/i }));
    await user.click(screen.getByRole('button', { name: /save upsell settings/i }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch.mock.calls[0][1].settings.upsell.enabled).toBe(false);
  });
});
