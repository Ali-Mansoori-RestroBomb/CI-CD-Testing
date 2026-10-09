import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, Link } from 'react-router-dom';
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../../../api/quickOnboarding.js', () => ({ downloadQrPdfs: vi.fn() }));
let mockUser = { role: 'root', permissions: [] };
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: mockUser }),
}));
import CredentialsCard, { buildWhatsAppLink } from '../CredentialsCard.jsx';

const result = {
  restaurant: { _id: 'r1', name: 'Sharma Dhaba' },
  tables: { count: 12, qrPdfUrl: '/api/v1/superadmin/restaurants/r1/table-qrs.pdf' },
  credentials: { loginUrl: 'https://app.x/login?u=9876543210', loginId: '9876543210', password: 'tamo-rike-basu-42', shownOnce: true },
};
const ui = (props = {}, r = result) => render(
  <MemoryRouter><CredentialsCard result={r} pollStatus={vi.fn().mockResolvedValue({})} {...props} /></MemoryRouter>,
);

describe('CredentialsCard', () => {
  it('shows login id and password once, warns it will not be shown again', () => {
    ui();
    expect(screen.getByText('9876543210')).toBeTruthy();
    expect(screen.getByText('tamo-rike-basu-42')).toBeTruthy();
    expect(screen.getByText(/won't be shown again/i)).toBeTruthy();
  });

  it('login QR encodes the URL only, never the password', () => {
    const { container } = ui();
    const qr = container.querySelector('[data-testid="login-qr"]');
    expect(qr.getAttribute('data-value')).toBe(result.credentials.loginUrl);
    expect(qr.getAttribute('data-value')).not.toContain('tamo');
  });

  it('WhatsApp link targets the owner with +91 and includes credentials', () => {
    const link = buildWhatsAppLink('9876543210', result.credentials, 'Sharma Dhaba');
    expect(link.startsWith('https://wa.me/919876543210?text=')).toBe(true);
    const text = decodeURIComponent(link.split('text=')[1]);
    expect(text).toContain('tamo-rike-basu-42');
    expect(text).toContain('https://app.x/login?u=9876543210');
  });

  it('flips to signed in when the poll says so', async () => {
    vi.useFakeTimers();
    const poll = vi.fn().mockResolvedValue({ ownerSignedIn: true, passwordChanged: true });
    ui({ pollStatus: poll, ownerPhone: '9876543210' });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByText(/owner signed in/i)).toBeTruthy();
    vi.useRealTimers();
  });

  it('QR PDFs is a download button, only when there are tables', () => {
    ui();
    expect(screen.getByRole('button', { name: /QR PDFs \(12 tables\)/ })).toBeTruthy();
    expect(document.querySelector('a[href*="qr-pdfs"]')).toBeNull();
  });

  it('no QR PDFs button when zero tables', () => {
    ui({}, { ...result, tables: { count: 0, qrPdfUrl: null } });
    expect(screen.queryByRole('button', { name: /QR PDFs/ })).toBeNull();
  });

  it('menu link goes to the quick menu page', () => {
    ui();
    expect(screen.getByText(/add menu from photos/i).getAttribute('href')).toBe('/superadmin/restaurants/quick/r1/menu');
  });

  it('Open full settings only for root or restaurants permission', () => {
    mockUser = { role: 'sales', permissions: ['onboarding'] };
    const { unmount } = ui();
    expect(screen.queryByText(/open full settings/i)).toBeNull();
    unmount();
    mockUser = { role: 'support', permissions: ['restaurants'] };
    ui();
    expect(screen.getByText(/open full settings/i)).toBeTruthy();
    mockUser = { role: 'root', permissions: [] };
  });

  it('card links open in a new tab so the password page is not left', () => {
    ui();
    const menu = screen.getByText(/add menu from photos/i);
    expect(menu.getAttribute('target')).toBe('_blank');
    expect(menu.getAttribute('rel')).toContain('noreferrer');
    const settings = screen.getByText(/open full settings/i);
    expect(settings.getAttribute('target')).toBe('_blank');
    expect(settings.getAttribute('rel')).toContain('noreferrer');
  });

  it('scopes the print stylesheet with a body class while mounted', () => {
    const { unmount } = ui();
    expect(document.body.classList.contains('print-credentials-card')).toBe(true);
    unmount();
    expect(document.body.classList.contains('print-credentials-card')).toBe(false);
  });

  describe('copy', () => {
    const orig = navigator.clipboard;
    afterEach(() => { Object.defineProperty(navigator, 'clipboard', { value: orig, configurable: true }); });
    const setClipboard = (v) => Object.defineProperty(navigator, 'clipboard', { value: v, configurable: true });

    it('shows Copied only after writeText resolves', async () => {
      const writeText = vi.fn().mockResolvedValue();
      setClipboard({ writeText });
      ui();
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy());
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('tamo-rike-basu-42'));
    });

    it('stays Copy when writeText rejects', async () => {
      const writeText = vi.fn().mockRejectedValue(new Error('denied'));
      setClipboard({ writeText });
      ui();
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      await waitFor(() => expect(writeText).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
    });

    it('stays Copy when the clipboard API is missing', async () => {
      setClipboard(undefined);
      ui();
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      await act(async () => {});
      expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
    });
  });

  describe('leaving through an in-app link asks first', () => {
    const page = () => render(
      <MemoryRouter initialEntries={['/card']}>
        <Link to="/elsewhere">Sidebar link</Link>
        <Routes>
          <Route path="/card" element={<CredentialsCard result={result} pollStatus={vi.fn().mockResolvedValue({})} />} />
          <Route path="/elsewhere" element={<p>elsewhere page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    afterEach(() => { vi.restoreAllMocks(); });

    it('cancel keeps the card on screen', () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      page();
      fireEvent.click(screen.getByText('Sidebar link'));
      expect(confirm).toHaveBeenCalled();
      expect(screen.getByText('tamo-rike-basu-42')).toBeTruthy();
      expect(screen.queryByText('elsewhere page')).toBeNull();
    });

    it('OK navigates', () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      page();
      fireEvent.click(screen.getByText('Sidebar link'));
      expect(screen.getByText('elsewhere page')).toBeTruthy();
    });

    it('new-tab card links do not ask', () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      page();
      // Stop happy-dom actually opening the new tab (it would fetch the URL).
      const noOpen = (e) => e.preventDefault();
      document.addEventListener('click', noOpen);
      try {
        fireEvent.click(screen.getByText(/add menu from photos/i));
      } finally { document.removeEventListener('click', noOpen); }
      expect(confirm).not.toHaveBeenCalled();
    });
  });
});
