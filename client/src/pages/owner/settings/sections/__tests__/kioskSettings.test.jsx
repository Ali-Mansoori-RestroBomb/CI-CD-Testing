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

  it('changing paymentMode and saving calls updateKioskSettings with the new paymentMode', async () => {
    updateKioskSettings.mockResolvedValue({ kiosk: { ...baseKiosk, paymentMode: 'both' } });
    const user = userEvent.setup();
    render(<KioskSettingsSection restaurant={restaurant} notify={vi.fn()} />);

    const bothBtn = await screen.findByRole('button', { name: /payment mode both/i });
    await user.click(bothBtn);

    await waitFor(() =>
      expect(updateKioskSettings).toHaveBeenCalledWith('r1', expect.objectContaining({ paymentMode: 'both' })),
    );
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
