import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import KotSettings from '../KotSettings.jsx';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    patch: vi.fn().mockResolvedValue({ data: {} }),
    post: vi.fn().mockResolvedValue({ data: { message: 'Test KOT sent' } }),
  },
}));

import axios from '../../../api/axiosInstance.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('KotSettings', () => {
  it('renders the KOT enabled toggle', () => {
    render(
      <KotSettings
        restaurant={{ settings: { kot: { enabled: true } } }}
        onSettingsSaved={vi.fn()}
      />
    );

    expect(screen.getByLabelText(/enable kitchen order tickets/i)).toBeInTheDocument();
  });

  it('renders the "Print KOT for takeaway/counter" checkbox default CHECKED when unset', () => {
    render(
      <KotSettings
        restaurant={{ settings: { kot: { enabled: true } } }}
        onSettingsSaved={vi.fn()}
      />
    );

    const checkbox = screen.getByLabelText(/print kot for takeaway\/counter/i);
    expect(checkbox).toBeInTheDocument();
    expect(checkbox).toBeChecked();
  });

  it('renders "Print KOT for takeaway/counter" CHECKED when settings.kot.printForTakeaway is true', () => {
    render(
      <KotSettings
        restaurant={{ settings: { kot: { enabled: true, printForTakeaway: true } } }}
        onSettingsSaved={vi.fn()}
      />
    );

    const checkbox = screen.getByLabelText(/print kot for takeaway\/counter/i);
    expect(checkbox).toBeChecked();
  });

  it('renders "Print KOT for takeaway/counter" UNCHECKED when settings.kot.printForTakeaway is false', () => {
    render(
      <KotSettings
        restaurant={{ settings: { kot: { enabled: true, printForTakeaway: false } } }}
        onSettingsSaved={vi.fn()}
      />
    );

    const checkbox = screen.getByLabelText(/print kot for takeaway\/counter/i);
    expect(checkbox).not.toBeChecked();
  });

  it('unchecking printForTakeaway + toggling saves kot with printForTakeaway: false and enabled present', async () => {
    const user = userEvent.setup();
    const onSettingsSaved = vi.fn();

    render(
      <KotSettings
        restaurant={{ settings: { kot: { enabled: true, printForTakeaway: true } } }}
        onSettingsSaved={onSettingsSaved}
      />
    );

    const checkbox = screen.getByLabelText(/print kot for takeaway\/counter/i);
    await user.click(checkbox);

    await waitFor(() => {
      expect(axios.patch).toHaveBeenCalledWith(
        '/restaurants/me',
        expect.objectContaining({
          settings: expect.objectContaining({
            kot: expect.objectContaining({
              printForTakeaway: false,
              enabled: true,
            }),
          }),
        })
      );
    });
  });

  it('toggling KOT enabled saves with both enabled and printForTakeaway', async () => {
    const user = userEvent.setup();
    const onSettingsSaved = vi.fn();

    render(
      <KotSettings
        restaurant={{ settings: { kot: { enabled: true, printForTakeaway: true } } }}
        onSettingsSaved={onSettingsSaved}
      />
    );

    const enabledToggle = screen.getByLabelText(/enable kitchen order tickets/i);
    await user.click(enabledToggle);

    await waitFor(() => {
      expect(axios.patch).toHaveBeenCalledWith(
        '/restaurants/me',
        expect.objectContaining({
          settings: expect.objectContaining({
            kot: expect.objectContaining({
              enabled: false,
              printForTakeaway: true,
            }),
          }),
        })
      );
    });
  });

  it('renders a Test print KOT button', () => {
    render(
      <KotSettings
        restaurant={{ settings: { kot: { enabled: true } } }}
        onSettingsSaved={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: /test print kot/i })).toBeInTheDocument();
  });
});
