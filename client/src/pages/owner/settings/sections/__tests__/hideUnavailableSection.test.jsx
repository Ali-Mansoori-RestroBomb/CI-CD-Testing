// settings.hideUnavailableOnApp has hidden switched-off dishes from the customer
// app since 2026-11-13, but had no switch in the dashboard. This is the switch.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { it, expect, vi } from 'vitest';
import HideUnavailableSection from '../HideUnavailableSection.jsx';

it('shows the stored choice and saves a change', async () => {
  const save = vi.fn(() => Promise.resolve());
  render(<HideUnavailableSection restaurant={{ settings: {} }} save={save} refetch={() => {}} />);
  expect(screen.getByRole('radio', { name: /show as unavailable/i })).toHaveAttribute('aria-checked', 'true');
  await userEvent.click(screen.getByRole('radio', { name: /hide from customers/i }));
  expect(save).toHaveBeenCalledWith({ settings: { hideUnavailableOnApp: true } });
});

it('reads an outlet that already hides (La Tinns) as Hide', () => {
  render(<HideUnavailableSection restaurant={{ settings: { hideUnavailableOnApp: true } }} save={vi.fn()} />);
  expect(screen.getByRole('radio', { name: /hide from customers/i })).toHaveAttribute('aria-checked', 'true');
});

it('puts the choice back if the save fails', async () => {
  const save = vi.fn(() => Promise.reject(new Error('down')));
  render(<HideUnavailableSection restaurant={{ settings: {} }} save={save} notify={() => {}} />);
  await userEvent.click(screen.getByRole('radio', { name: /hide from customers/i }));
  expect(screen.getByRole('radio', { name: /show as unavailable/i })).toHaveAttribute('aria-checked', 'true');
});
