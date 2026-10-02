import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../../api/quickOnboarding.js', () => ({ downloadQrPdfs: vi.fn() }));
let mockUser = { role: 'root', permissions: [] };
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: mockUser }),
}));
import CredentialsCard, { buildWhatsAppLink } from '../CredentialsCard.jsx';

const result = {
  restaurant: { _id: 'r1', name: 'Sharma Dhaba' },
  tables: { count: 12, qrPdfUrl: '/api/v1/superadmin/marketing-kits/r1/qr-pdfs' },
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
});
