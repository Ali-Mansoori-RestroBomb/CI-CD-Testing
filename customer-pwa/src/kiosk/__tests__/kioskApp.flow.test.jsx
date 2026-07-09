/**
 * Vitest: KioskApp — stage state machine shell.
 * - shows the Attract stage first (config enabled, not loading)
 * - tapping Attract advances to the orderType stage (placeholder in this task;
 *   real screens land in Phase 4)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const kioskConfig = {
  enabled: true,
  paymentMode: 'counter',
  orderTypes: { dineIn: true, takeaway: true },
  askName: true,
  askPhone: true,
  autoResetSeconds: 15,
  restaurant: { name: 'Crunchiz 101' },
};

vi.mock('../useKioskConfig.js', () => ({
  useKioskConfig: vi.fn(() => ({ config: kioskConfig, loading: false, error: null })),
}));

vi.mock('../useKioskMenu.js', () => ({
  useKioskMenu: vi.fn(() => ({ categories: [], itemsByCategory: {}, loading: false, error: null })),
}));

vi.mock('../../api.js', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ data: { tableToken: 'COUNTER-TOK' } }),
  },
  placeOrder: vi.fn(),
  getOrderStatus: vi.fn(),
  getPaymentConfig: vi.fn(),
  createPaymentOrder: vi.fn(),
}));

import KioskApp from '../KioskApp.jsx';

function renderKioskApp() {
  return render(
    <MemoryRouter initialEntries={['/r/RID/kiosk']}>
      <Routes>
        <Route path="/r/:restaurantId/kiosk" element={<KioskApp />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('KioskApp', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the Attract stage first, then advances to orderType on tap', async () => {
    renderKioskApp();

    const attract = await screen.findByTestId('kiosk-attract');
    expect(attract).toBeInTheDocument();
    expect(attract).toHaveTextContent('Crunchiz 101');
    expect(screen.queryByTestId('kiosk-stage-orderType')).toBeNull();

    fireEvent.click(attract);

    expect(await screen.findByTestId('kiosk-stage-orderType')).toBeInTheDocument();
    expect(screen.queryByTestId('kiosk-attract')).toBeNull();
  });
});
