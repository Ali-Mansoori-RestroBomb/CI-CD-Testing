import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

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
vi.mock('qrcode.react', () => ({
  QRCodeSVG: (p) => <svg data-testid="wa-qr" {...p} />,
}));

import WhatsappSection from '../WhatsappSection.jsx';

const baseRestaurant = (waOver = {}) => ({
  _id: 'r1',
  settings: { whatsapp: { ebillEnabled: false, pulseEnabled: false, ...waOver } },
});

beforeEach(() => {
  linkWhatsapp.mockReset();
  getWhatsappQr.mockReset();
  getWhatsappStatus.mockReset();
  unlinkWhatsapp.mockReset();
  updateWhatsappSettings.mockReset();
  setWhatsappConsent.mockReset();
  getWhatsappCustomers.mockReset();
  getWhatsappStatus.mockResolvedValue({ status: 'connected' });
  getWhatsappCustomers.mockResolvedValue({ customers: [] });
  updateWhatsappSettings.mockResolvedValue({ whatsapp: {} });
});

describe('WhatsappSection — customizable e-bill message wording', () => {
  it('renders both message textareas empty by default, with the placeholder legend', async () => {
    render(<WhatsappSection restaurant={baseRestaurant()} refetch={vi.fn()} notify={vi.fn()} />);
    await waitFor(() => expect(getWhatsappStatus).toHaveBeenCalled());

    const normalBox = screen.getByLabelText(/bill message/i);
    const safeBox = screen.getByLabelText(/safe.?mode message/i);
    expect(normalBox).toHaveValue('');
    expect(safeBox).toHaveValue('');
    expect(screen.getByText('{name}')).toBeInTheDocument();
    expect(screen.getByText('{invoiceNumber}')).toBeInTheDocument();
    expect(screen.getByText('{total}')).toBeInTheDocument();
    expect(screen.getByText('{link}')).toBeInTheDocument();
  });

  it('pre-fills both textareas from the restaurant’s saved templates', async () => {
    const r = baseRestaurant({
      ebillMessageTemplate: 'Thanks {name}! Bill {invoiceNumber}: {link}',
      ebillSafeModeTemplate: 'Hi {name}, bill {invoiceNumber} coming.',
    });
    render(<WhatsappSection restaurant={r} refetch={vi.fn()} notify={vi.fn()} />);
    await waitFor(() => expect(getWhatsappStatus).toHaveBeenCalled());

    expect(screen.getByLabelText(/bill message/i)).toHaveValue('Thanks {name}! Bill {invoiceNumber}: {link}');
    expect(screen.getByLabelText(/safe.?mode message/i)).toHaveValue('Hi {name}, bill {invoiceNumber} coming.');
  });

  it('editing then saving sends both templates together to updateWhatsappSettings', async () => {
    const user = userEvent.setup();
    render(<WhatsappSection restaurant={baseRestaurant()} refetch={vi.fn()} notify={vi.fn()} />);
    await waitFor(() => expect(getWhatsappStatus).toHaveBeenCalled());

    await user.type(screen.getByLabelText(/bill message/i), 'Bill {{invoiceNumber}: {{link}');
    await user.click(screen.getByRole('button', { name: /save (message )?wording/i }));

    await waitFor(() => expect(updateWhatsappSettings).toHaveBeenCalledWith('r1', {
      ebillMessageTemplate: 'Bill {invoiceNumber}: {link}',
      ebillSafeModeTemplate: '',
    }));
  });

  it('calls refetch after a successful save and notify(error) on failure', async () => {
    const user = userEvent.setup();
    const refetch = vi.fn();
    const notify = vi.fn();
    render(<WhatsappSection restaurant={baseRestaurant()} refetch={refetch} notify={notify} />);
    await waitFor(() => expect(getWhatsappStatus).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: /save (message )?wording/i }));
    await waitFor(() => expect(refetch).toHaveBeenCalled());

    updateWhatsappSettings.mockRejectedValueOnce({ response: { data: { error: 'nope' } } });
    await user.click(screen.getByRole('button', { name: /save (message )?wording/i }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', 'nope'));
  });
});

describe('WhatsappSection — linking that never reaches a QR', () => {
  it('stops "Starting…" and says so when the server gives up (status back to logged_out)', async () => {
    getWhatsappStatus.mockResolvedValue({ status: 'logged_out' });
    linkWhatsapp.mockResolvedValue({ status: 'connecting' });
    getWhatsappQr.mockResolvedValue({ qr: null, status: 'logged_out' });
    const notify = vi.fn();
    const user = userEvent.setup();
    render(<WhatsappSection restaurant={baseRestaurant()} refetch={vi.fn()} notify={notify} />);
    await waitFor(() => expect(getWhatsappStatus).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: /link whatsapp/i }));
    expect(screen.getByRole('button', { name: /starting/i })).toBeDisabled();

    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', expect.stringMatching(/try again/i)), { timeout: 4000 });
    expect(screen.getByRole('button', { name: /link whatsapp/i })).toBeEnabled();
  });
});
