// The control that writes settings.kitchen.mode — the setting every other surface reads.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const patch = vi.fn(() => Promise.resolve({ data: {} }));
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    patch: (...a) => patch(...a),
    get: () => Promise.resolve({ data: {} }),
    post: () => Promise.resolve({ data: {} }),
  },
}));

import KitchenAbsorbedSection from '../sections/KitchenAbsorbedSection.jsx';

const onScreen = {
  settings: { kitchen: { mode: 'kds', railModeEnabled: false, autoFireBufferMinutes: 3, stations: [] } },
};

beforeEach(() => patch.mockClear());

function kitchenPayload() {
  return patch.mock.calls[0][1].settings.kitchen;
}

describe('kitchen display mode', () => {
  it('saves printed-tickets-only when the owner picks it', async () => {
    render(<KitchenAbsorbedSection restaurant={onScreen} refetch={vi.fn()} notify={vi.fn()} />);
    await userEvent.click(screen.getByLabelText(/printed tickets only/i));
    await userEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(kitchenPayload().mode).toBe('kot_only');
  });

  it('saves the screen mode when the owner picks it back', async () => {
    render(<KitchenAbsorbedSection
      restaurant={{ settings: { kitchen: { mode: 'kot_only' } } }} refetch={vi.fn()} notify={vi.fn()} />);
    await userEvent.click(screen.getByLabelText(/kitchen display/i));
    await userEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(kitchenPayload().mode).toBe('kds');
  });

  it('hydrates from what is stored, so opening settings does not silently flip it', async () => {
    render(<KitchenAbsorbedSection
      restaurant={{ settings: { kitchen: { mode: 'kot_only' } } }} refetch={vi.fn()} notify={vi.fn()} />);
    expect(screen.getByLabelText(/printed tickets only/i)).toBeChecked();
  });

  it('defaults to the screen when the setting has never been touched', async () => {
    render(<KitchenAbsorbedSection restaurant={{ settings: {} }} refetch={vi.fn()} notify={vi.fn()} />);
    expect(screen.getByLabelText(/kitchen display/i)).toBeChecked();
  });

  it('still sends the other kitchen keys it always did', async () => {
    render(<KitchenAbsorbedSection restaurant={onScreen} refetch={vi.fn()} notify={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    // The server whitelist has to name every key this screen sends; a past bug here
    // made rail/auto-fire changes save successfully and change nothing.
    expect(kitchenPayload()).toHaveProperty('railModeEnabled');
    expect(kitchenPayload()).toHaveProperty('autoFireBufferMinutes');
  });
});
