/**
 * #16 — the customer details screen on a phone.
 *
 * Reported as "cramped/unclear on mobile compared to desktop". Two surfaces:
 *
 *  · The Customers LIST was an eight-column table inside overflow-x-auto. On a
 *    390px screen you scrolled sideways to read a row, which meant you could no
 *    longer see whose row it was by the time you reached the spend column.
 *  · The DETAIL drawer packed four stat tiles across (~70px each — narrower
 *    than the words "Total Spend" and narrower than ₹1,23,456), and its only
 *    exits were 32px icons. The drawer is full-width on a phone, so there is no
 *    backdrop to tap: those icons are the only way out.
 *
 * Desktop is deliberately unchanged — the request was about mobile only. The
 * assertions below are on the responsive prefixes, because that is exactly what
 * an unrelated styling edit would quietly drop.
 */
import { render, screen, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn(() => Promise.resolve({ data: {} })), patch: vi.fn(), post: vi.fn() },
}));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }),
}));
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ plan: { tier: 'growth', isActive: true } }),
}));
vi.mock('../../../config/plans.js', () => ({ hasPlanFeature: () => true }));
vi.mock('../../../api/customers.js', () => ({
  getCustomerLoyalty: vi.fn(() => Promise.resolve({ data: { balance: 340, transactions: [] } })),
  adjustCustomerLoyalty: vi.fn(),
}));

import axios from '../../../api/axiosInstance.js';
import CustomersPage from '../CustomersPage.jsx';
import CustomerDetailDrawer from '../CustomerDetailDrawer.jsx';

const CUSTOMERS = [
  { _id: 'c1', name: 'Asha Kulkarni', phone: '9876543210', orderCount: 12, totalSpend: 123456, loyaltyPoints: 340, lastSeenAt: '2026-08-01T10:00:00Z', segment: 'vip', tags: ['regular', 'veg', 'window', 'late'] },
  { _id: 'c2', name: '', phone: '9000000000', orderCount: 1, totalSpend: 0, lastSeenAt: null, segment: 'new', tags: [] },
];

const DETAIL = {
  customer: { _id: 'c1', name: 'Asha Kulkarni', phone: '9876543210', segment: 'vip', tags: ['regular'], notes: [], firstSeenAt: '2026-01-01T00:00:00Z', lastSeenAt: '2026-08-01T00:00:00Z' },
  orders: [],
  favoriteItems: [],
  stats: { totalOrders: 12, totalSpend: 123456, avgOrderValue: 1029, daysSinceLastVisit: 3 },
};

beforeEach(() => {
  vi.clearAllMocks();
  axios.get.mockImplementation((url) => {
    if (url.includes('/customers/c1')) return Promise.resolve({ data: DETAIL });
    if (url.includes('/loyalty')) return Promise.resolve({ data: { balance: 340, transactions: [] } });
    return Promise.resolve({ data: { customers: CUSTOMERS, total: 2, summary: null } });
  });
});

const findCards = async () => await screen.findByTestId('customer-cards');

describe('Customers list on a phone', () => {
  it('renders a card per customer alongside the desktop table', async () => {
    render(<CustomersPage />);
    const cards = await findCards();
    expect(within(cards).getAllByRole('button')).toHaveLength(2);
  });

  it('hides the sideways-scrolling table below md, and the cards above it', async () => {
    const { container } = render(<CustomersPage />);
    const cards = await findCards();
    expect(cards.className).toMatch(/\bmd:hidden\b/);

    const tableWrap = container.querySelector('table')?.parentElement;
    expect(tableWrap.className).toMatch(/\bhidden\b/);
    expect(tableWrap.className).toMatch(/\bmd:block\b/);
  });

  it('puts name, phone, orders, spend and last visit on the card — no sideways scroll to read a row', async () => {
    render(<CustomersPage />);
    const card = within(await findCards()).getAllByRole('button')[0];
    expect(within(card).getByText('Asha Kulkarni')).toBeInTheDocument();
    expect(within(card).getByText('9876543210')).toBeInTheDocument();
    expect(within(card).getByText('12')).toBeInTheDocument();
    expect(within(card).getByText('₹1,23,456')).toBeInTheDocument();
    expect(within(card).getByText('340 pts')).toBeInTheDocument();
    expect(within(card).getByText('VIP')).toBeInTheDocument();
  });

  it('says "No name" and "Never" rather than leaving a card looking broken', async () => {
    render(<CustomersPage />);
    const card = within(await findCards()).getAllByRole('button')[1];
    expect(within(card).getByText('No name')).toBeInTheDocument();
    expect(within(card).getByText('Never')).toBeInTheDocument();
  });

  it('caps the tag list the same way the table does', async () => {
    render(<CustomersPage />);
    const card = within(await findCards()).getAllByRole('button')[0];
    expect(within(card).getByText('+1')).toBeInTheDocument();
  });

  it('drops the page padding from 64px to 32px on a phone — a 390px screen cannot spare it', async () => {
    const { container } = render(<CustomersPage />);
    await findCards();
    expect(container.firstChild.className).toMatch(/\bpx-4\b/);
    expect(container.firstChild.className).toMatch(/\bsm:px-8\b/);
  });
});

describe('Customer detail drawer on a phone', () => {
  const renderDrawer = async () => {
    const r = render(<CustomerDetailDrawer customerId="c1" restaurantId="r1" onClose={() => {}} />);
    await screen.findByRole('heading', { name: 'Asha Kulkarni' });
    return r;
  };

  it('stacks the four stat tiles 2-up instead of squeezing them to ~70px', async () => {
    await renderDrawer();
    const grid = screen.getByText('Total Spend').closest('div').parentElement;
    expect(grid.className).toMatch(/\bgrid-cols-2\b/);
    expect(grid.className).toMatch(/\bsm:grid-cols-4\b/);
  });

  it('shows the spend figure in full', async () => {
    await renderDrawer();
    expect(screen.getByText('₹1,23,456')).toBeInTheDocument();
  });

  it('gives Close, Call and WhatsApp a 44px target — on mobile they are the only way out', async () => {
    await renderDrawer();
    for (const name of [/close/i, /call this customer/i, /whatsapp this customer/i]) {
      const el = screen.getByLabelText(name);
      expect(el.className, `${name} should be 44px on mobile`).toMatch(/\bh-11 w-11\b/);
      expect(el.className, `${name} should stay compact at sm+`).toMatch(/sm:h-8/);
    }
  });

  it('makes the tag delete a real target rather than a bare × glyph', async () => {
    await renderDrawer();
    const remove = screen.getByLabelText('Remove tag regular');
    expect(remove.className).toMatch(/\bh-6 w-6\b/);
  });

  it('gives the note composer a thumb-sized field and button', async () => {
    await renderDrawer();
    expect(screen.getByLabelText('Add note').className).toMatch(/min-h-\[44px\]/);
    const add = screen.getAllByRole('button', { name: /^add$/i }).at(-1);
    expect(add.className).toMatch(/min-h-\[44px\]/);
  });

  it('drops the Details block to one column so a date cannot wrap mid-value', async () => {
    await renderDrawer();
    const grid = screen.getByText('First visit:').closest('div').parentElement;
    expect(grid.className).toMatch(/\bgrid-cols-1\b/);
    expect(grid.className).toMatch(/\bsm:grid-cols-2\b/);
  });

  it('contains its own scrolling — a flick past the end must not move the list behind it', async () => {
    const { container } = await renderDrawer();
    const panel = container.querySelector('.overscroll-contain');
    expect(panel).toBeTruthy();
  });
});
