import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getKioskSettings = vi.fn();
const updateKioskSettings = vi.fn();
vi.mock('../../../../../api/kiosk.js', () => ({
  getKioskSettings: (...a) => getKioskSettings(...a),
  updateKioskSettings: (...a) => updateKioskSettings(...a),
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: (p) => <svg data-testid="kiosk-qr" {...p} />,
}));

import KioskSettingsSection from '../KioskSettingsSection.jsx';

const restaurant = { _id: 'r1', name: 'Cafe' };

const baseKiosk = {
  enabled: true,
  paymentMode: 'counter',
  orderTypes: { dineIn: true, takeaway: true },
  askName: true,
  askPhone: true,
  autoResetSeconds: 15,
  hasExitPin: false,
};

beforeEach(() => {
  getKioskSettings.mockReset();
  updateKioskSettings.mockReset();
  getKioskSettings.mockResolvedValue({ kiosk: baseKiosk });
});

describe('KioskSettingsSection', () => {
  it('renders the current settings from the loaded kiosk config', async () => {
    render(<KioskSettingsSection restaurant={restaurant} notify={vi.fn()} />);

    await waitFor(() => expect(getKioskSettings).toHaveBeenCalledWith('r1'));

    const counterBtn = await screen.findByRole('button', { name: /payment mode counter/i });
    expect(counterBtn).toHaveAttribute('aria-pressed', 'true');
    const selfBtn = screen.getByRole('button', { name: /payment mode self/i });
    expect(selfBtn).toHaveAttribute('aria-pressed', 'false');
  });

  it('disables Self and Both (real self-pay QR generation is not built yet) while keeping Counter selectable', async () => {
    render(<KioskSettingsSection restaurant={restaurant} notify={vi.fn()} />);

    const counterBtn = await screen.findByRole('button', { name: /payment mode counter/i });
    const selfBtn = screen.getByRole('button', { name: /payment mode self/i });
    const bothBtn = screen.getByRole('button', { name: /payment mode both/i });

    expect(counterBtn).toBeEnabled();
    expect(selfBtn).toBeDisabled();
    expect(bothBtn).toBeDisabled();
    expect(screen.getAllByText(/coming soon/i).length).toBeGreaterThan(0);
  });

  it('clicking a disabled Self/Both option never calls updateKioskSettings', async () => {
    const user = userEvent.setup();
    render(<KioskSettingsSection restaurant={restaurant} notify={vi.fn()} />);

    const selfBtn = await screen.findByRole('button', { name: /payment mode self/i });
    await user.click(selfBtn);

    expect(updateKioskSettings).not.toHaveBeenCalled();
  });

  it('clicking Counter still persists the change', async () => {
    updateKioskSettings.mockResolvedValue({ kiosk: { ...baseKiosk, paymentMode: 'counter' } });
    const user = userEvent.setup();
    getKioskSettings.mockResolvedValue({ kiosk: { ...baseKiosk, paymentMode: 'self' } });
    render(<KioskSettingsSection restaurant={restaurant} notify={vi.fn()} />);

    const counterBtn = await screen.findByRole('button', { name: /payment mode counter/i });
    await user.click(counterBtn);

    await waitFor(() =>
      expect(updateKioskSettings).toHaveBeenCalledWith('r1', expect.objectContaining({ paymentMode: 'counter' })),
    );
  });

  it('when the saved value is already self, the Self button still shows as selected but stays disabled', async () => {
    getKioskSettings.mockResolvedValue({ kiosk: { ...baseKiosk, paymentMode: 'self' } });
    render(<KioskSettingsSection restaurant={restaurant} notify={vi.fn()} />);

    const selfBtn = await screen.findByRole('button', { name: /payment mode self/i });
    expect(selfBtn).toHaveAttribute('aria-pressed', 'true');
    expect(selfBtn).toBeDisabled();
    const counterBtn = screen.getByRole('button', { name: /payment mode counter/i });
    expect(counterBtn).toBeEnabled();
  });

  it('entering a 4-digit PIN and saving sends exitPin in the PATCH body', async () => {
    updateKioskSettings.mockResolvedValue({ kiosk: { ...baseKiosk, hasExitPin: true } });
    const user = userEvent.setup();
    render(<KioskSettingsSection restaurant={restaurant} notify={vi.fn()} />);

    const pinInput = await screen.findByLabelText(/exit pin/i);
    await user.type(pinInput, '4821');
    const saveBtn = screen.getByRole('button', { name: /save pin/i });
    await user.click(saveBtn);

    await waitFor(() =>
      expect(updateKioskSettings).toHaveBeenCalledWith('r1', { exitPin: '4821' }),
    );
  });
});
