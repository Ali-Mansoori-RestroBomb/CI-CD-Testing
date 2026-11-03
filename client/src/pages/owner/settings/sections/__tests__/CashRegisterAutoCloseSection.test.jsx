import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CashRegisterAutoCloseSection from '../CashRegisterAutoCloseSection.jsx';

const toggle = () => screen.getByRole('checkbox', { name: /close the drawer automatically/i });

describe('CashRegisterAutoCloseSection', () => {
  it('is off when the outlet never set it', () => {
    render(<CashRegisterAutoCloseSection restaurant={{ settings: {} }} save={vi.fn()} />);
    expect(toggle().checked).toBe(false);
  });

  it('shows the stored value', () => {
    render(<CashRegisterAutoCloseSection restaurant={{ settings: { cashRegister: { autoDayClose: true } } }} save={vi.fn()} />);
    expect(toggle().checked).toBe(true);
  });

  it('saves only its own field when turned on', async () => {
    const save = vi.fn().mockResolvedValue();
    render(<CashRegisterAutoCloseSection restaurant={{ settings: {} }} save={save} />);
    fireEvent.click(toggle());
    await waitFor(() => expect(save).toHaveBeenCalledWith({ settings: { cashRegister: { autoDayClose: true } } }));
  });

  it('goes back to off when the save fails', async () => {
    const save = vi.fn().mockResolvedValue(false); // SettingsContent's save() on a failed PATCH
    render(<CashRegisterAutoCloseSection restaurant={{ settings: {} }} save={save} />);
    fireEvent.click(toggle());
    await waitFor(() => expect(save).toHaveBeenCalled());
    await waitFor(() => expect(toggle().checked).toBe(false));
  });
});
