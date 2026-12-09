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

  it('locks Self and Both until Razorpay is set up, and says what to set up', async () => {
    getKioskSettings.mockResolvedValue({ kiosk: baseKiosk, selfPay: { ready: false, reason: 'gateway' } });
    render(<KioskSettingsSection restaurant={restaurant} notify={vi.fn()} />);

    const counterBtn = await screen.findByRole('button', { name: /payment mode counter/i });
    expect(counterBtn).toBeEnabled();
    expect(screen.getByRole('button', { name: /payment mode self/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /payment mode both/i })).toBeDisabled();
    expect(screen.getByText(/set up Razorpay in Payment settings/i)).toBeInTheDocument();
    expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument();
  });

  it('locks Self and Both when the server sends no self-pay status', async () => {
    render(<KioskSettingsSection restaurant={restaurant} notify={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /payment mode self/i })).toBeDisabled();
  });

  it('unlocks Self and Both when self-pay is ready, and saves the pick', async () => {
    getKioskSettings.mockResolvedValue({ kiosk: baseKiosk, selfPay: { ready: true, reason: null } });
    updateKioskSettings.mockResolvedValue({ kiosk: { ...baseKiosk, paymentMode: 'both' }, selfPay: { ready: true, reason: null } });
    const user = userEvent.setup();
    render(<KioskSettingsSection restaurant={restaurant} notify={vi.fn()} />);

    const bothBtn = await screen.findByRole('button', { name: /payment mode both/i });
    expect(bothBtn).toBeEnabled();
    expect(screen.getByRole('button', { name: /payment mode self/i })).toBeEnabled();
    await user.click(bothBtn);

    await waitFor(() =>
      expect(updateKioskSettings).toHaveBeenCalledWith('r1', expect.objectContaining({ paymentMode: 'both' })),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: /payment mode both/i })).toHaveAttribute('aria-pressed', 'true'));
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
