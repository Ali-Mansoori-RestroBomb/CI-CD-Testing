import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const getBusinessPage = vi.fn();
// The 404 case goes through a plain function, not the spy: the spy records the
// rejected promise it returned, and vitest then reports that copy as unhandled.
let notFound = false;
vi.mock('../../../api.js', () => ({
  getBusinessPage: (...a) => (notFound ? Promise.reject(new Error('Not found')) : getBusinessPage(...a)),
}));

import BusinessPage from '../BusinessPage.jsx';

const biz = (over = {}) => ({
  restaurantId: 'r1', slug: 'bennepodi', name: 'BENNEPODI', legalName: 'Benne Foods LLP', logo: null,
  address: '12 MG Road, Ahmedabad, Gujarat 380001', gstin: '24ABCDE1234F1Z5', fssai: '10720000000000',
  phone: '9898989898', email: null, operatingHours: [{ dayOfWeek: 1, opens: '08:00', closes: '22:00' }],
  gstRatePercent: 5, delivers: false, ordersOnline: true,
  menu: [{ category: 'Dose', items: [{ name: 'Masala Dose', price: 120, isVeg: true }] }],
  policies: { terms: null, privacy: null, refund: null, delivery: null },
  ...over,
});

const at = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/b/:slug" element={<BusinessPage />} />
      <Route path="/b/:slug/:page" element={<BusinessPage />} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => { getBusinessPage.mockReset(); notFound = false; });

describe('BusinessPage', () => {
  it('home: business details, menu with prices, order link and every policy link', async () => {
    getBusinessPage.mockResolvedValue(biz());
    at('/b/bennepodi');
    expect(await screen.findByText('Masala Dose')).toBeInTheDocument();
    expect(screen.getByText('₹120')).toBeInTheDocument();
    expect(screen.getByText(/GST at 5%/)).toBeInTheDocument();
    expect(screen.getAllByText('24ABCDE1234F1Z5', { exact: false }).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: '9898989898' })).toHaveAttribute('href', 'tel:9898989898');
    expect(screen.getByRole('link', { name: 'Order online' })).toHaveAttribute('href', '/order/bennepodi');
    for (const t of ['Contact us', 'Terms & Conditions', 'Privacy Policy', 'Refund & Cancellation Policy', 'Delivery & Shipping Policy']) {
      expect(screen.getByRole('link', { name: t })).toHaveAttribute('href', expect.stringMatching(/^\/b\/bennepodi\//));
    }
  });

  it('refund page shows the standard wording, filled with the store', async () => {
    getBusinessPage.mockResolvedValue(biz());
    at('/b/bennepodi/refund');
    expect(await screen.findByRole('heading', { name: 'Refund & Cancellation Policy' })).toBeInTheDocument();
    expect(screen.getByText(/5–7 working days/)).toBeInTheDocument();
    expect(screen.getByText(/call 9898989898/)).toBeInTheDocument();
  });

  it("a store that doesn't deliver says pickup only, no shipping", async () => {
    getBusinessPage.mockResolvedValue(biz());
    at('/b/bennepodi/delivery');
    expect(await screen.findByText(/does not deliver or ship orders/)).toBeInTheDocument();
  });

  it("the owner's own text replaces the standard wording", async () => {
    getBusinessPage.mockResolvedValue(biz({ policies: { terms: 'Our own terms.', privacy: null, refund: null, delivery: null } }));
    at('/b/bennepodi/terms');
    expect(await screen.findByText('Our own terms.')).toBeInTheDocument();
    expect(screen.queryByText(/Governing law/)).toBeNull();
  });

  it('unknown store renders the fallback', async () => {
    notFound = true;
    render(<MemoryRouter><BusinessPage slug="nope" fallback={<p>Scan to order</p>} /></MemoryRouter>);
    expect(await screen.findByText('Scan to order')).toBeInTheDocument();
  });
});
