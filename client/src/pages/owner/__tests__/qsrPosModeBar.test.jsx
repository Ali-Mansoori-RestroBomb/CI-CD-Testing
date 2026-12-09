import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const RESTAURANT = {
  _id: 'r1',
  segment: 'cafe',
  plan: { tier: 'enterprise', isActive: true, featureOverrides: { fastPos: true } },
  settings: { fastPos: { captureCustomer: false }, deliveryEnabled: false },
  flags: {},
};

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (url === '/restaurants/me') return Promise.resolve({ data: RESTAURANT });
      if (String(url).includes('/menu/order-items')) {
        return Promise.resolve({ data: [{ _id: 'm1', name: 'Pav Bhaji', category: 'Mains', price: 120, isVeg: true }] });
      }
      if (String(url).includes('/tables/for-order')) {
        return Promise.resolve({ data: [{ _id: 't1', tableNumber: 1 }] });
      }
      return Promise.resolve({ data: [] });
    }),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));

import QsrPosPage from '../QsrPosPage.jsx';

function setViewport(narrow) {
  const listeners = new Set();
  window.matchMedia = vi.fn(() => ({
    matches: narrow,
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
  }));
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => { delete window.matchMedia; });

describe('Fast POS order mode bar', () => {
  it('renders the page without throwing on a phone', async () => {
    // Nothing else in the suite renders this page, so this is the only guard
    // against a runtime error in its JSX.
    setViewport(true);
    render(<QsrPosPage />);
    await waitFor(() => expect(screen.getByPlaceholderText(/search menu items/i)).toBeInTheDocument());
  });

  it('shows the mode toggle exactly once, above the search box', async () => {
    setViewport(true);
    render(<QsrPosPage />);
    const takeaway = await screen.findByRole('button', { name: /^takeaway$/i });
    const search = screen.getByPlaceholderText(/search menu items/i);
    expect(screen.getAllByRole('button', { name: /^takeaway$/i })).toHaveLength(1);
    // The bar must come BEFORE the search box in the document.
    expect(takeaway.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('offers a spot picker inline once the table mode is selected', async () => {
    // Otherwise the top bar is a trap: pick the table mode on a phone and the
    // only table picker is down in the cart, which cannot be opened yet.
    setViewport(true);
    render(<QsrPosPage />);
    await screen.findByRole('button', { name: /^takeaway$/i });
    expect(await screen.findByRole('combobox')).toBeInTheDocument();
  });

  it('keeps the toggle in the cart footer on a wide screen', async () => {
    setViewport(false);
    render(<QsrPosPage />);
    const takeaway = await screen.findByRole('button', { name: /^takeaway$/i });
    const search = screen.getByPlaceholderText(/search menu items/i);
    expect(screen.getAllByRole('button', { name: /^takeaway$/i })).toHaveLength(1);
    // Now it comes AFTER the search box — it lives in the cart panel.
    expect(takeaway.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });
});
