import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * BUG-013 (bug tracker): "Adding custom text to send E-Bills but still going
 * Default message only, also e-bill should to send invoices or bills url".
 *
 * Root cause was never the save/template path (both already worked) — a
 * number in its first 14 days after linking always sends the SAFE-MODE
 * wording with no link or PDF, by anti-ban design (server/.../ebillDelivery.js),
 * and the Settings screen never told the owner that was happening on purpose.
 * getStatus now reports `safeMode`/`safeModeDaysLeft`; this pins the notice
 * that explains it.
 */
const linkWhatsapp = vi.fn();
const getWhatsappQr = vi.fn();
const getWhatsappStatus = vi.fn();
const unlinkWhatsapp = vi.fn();
const updateWhatsappSettings = vi.fn();
const setWhatsappConsent = vi.fn();
const getWhatsappCustomers = vi.fn();
vi.mock('../../../../../api/whatsapp.js', () => ({
  linkWhatsapp: (...a) => linkWhatsapp(...a),
  getWhatsappQr: (...a) => getWhatsappQr(...a),
  getWhatsappStatus: (...a) => getWhatsappStatus(...a),
  unlinkWhatsapp: (...a) => unlinkWhatsapp(...a),
  updateWhatsappSettings: (...a) => updateWhatsappSettings(...a),
  setWhatsappConsent: (...a) => setWhatsappConsent(...a),
  getWhatsappCustomers: (...a) => getWhatsappCustomers(...a),
}));
vi.mock('qrcode.react', () => ({ QRCodeSVG: (p) => <svg data-testid="wa-qr" {...p} /> }));

import WhatsappSection from '../WhatsappSection.jsx';

const baseRestaurant = (waOver = {}) => ({
  _id: 'r1',
  settings: { whatsapp: { ebillEnabled: true, pulseEnabled: false, ...waOver } },
});

beforeEach(() => {
  [linkWhatsapp, getWhatsappQr, getWhatsappStatus, unlinkWhatsapp, updateWhatsappSettings, setWhatsappConsent, getWhatsappCustomers]
    .forEach((m) => m.mockReset());
  getWhatsappCustomers.mockResolvedValue({ customers: [] });
  updateWhatsappSettings.mockResolvedValue({ whatsapp: {} });
});

describe('WhatsappSection — safe-mode notice', () => {
  it('explains why custom wording and the link are not going out, with days remaining', async () => {
    getWhatsappStatus.mockResolvedValue({ status: 'connected', safeMode: true, safeModeDaysLeft: 11 });
    render(<WhatsappSection restaurant={baseRestaurant()} refetch={vi.fn()} notify={vi.fn()} />);
    await waitFor(() => expect(getWhatsappStatus).toHaveBeenCalled());

    expect(screen.getByText(/11 day/i)).toBeInTheDocument();
    expect(screen.getByText(/no link or invoice/i)).toBeInTheDocument();
  });

  it('says nothing once the number is past its warm-up window', async () => {
    getWhatsappStatus.mockResolvedValue({ status: 'connected', safeMode: false, safeModeDaysLeft: 0 });
    render(<WhatsappSection restaurant={baseRestaurant()} refetch={vi.fn()} notify={vi.fn()} />);
    await waitFor(() => expect(getWhatsappStatus).toHaveBeenCalled());

    expect(screen.queryByText(/no link or invoice/i)).not.toBeInTheDocument();
  });
});
