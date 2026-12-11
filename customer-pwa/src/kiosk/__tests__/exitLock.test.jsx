/**
 * Vitest: ExitPinOverlay + KioskApp's corner long-press exit gesture.
 * - ExitPinOverlay: correct pin (mocked ok:true) calls onExit; wrong pin
 *   (mocked ok:false) does NOT call onExit, shows the error/shake state, and
 *   clears the entered digits so the pad is ready for another attempt.
 * - KioskApp: holding the hidden corner hotspot for 3s opens the overlay;
 *   releasing early cancels the pending timer so the overlay never opens.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const postMock = vi.fn();
vi.mock('../../api.js', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ data: { tableToken: 'COUNTER-TOK' } }),
    post: (...args) => postMock(...args),
  },
  placeOrder: vi.fn(),
  getOrderStatus: vi.fn(),
  getPaymentConfig: vi.fn(),
  createPaymentOrder: vi.fn(),
}));

import ExitPinOverlay from '../ExitPinOverlay.jsx';

function enterPin(pin) {
  pin.split('').forEach((digit) => {
    fireEvent.click(screen.getByTestId(`kiosk-exitpin-key-${digit}`));
  });
}

describe('ExitPinOverlay', () => {
  beforeEach(() => {
    postMock.mockReset();
  });

  it('calls onExit when the api confirms the correct pin', async () => {
    postMock.mockResolvedValue({ data: { ok: true } });
    const onExit = vi.fn();
    const onClose = vi.fn();
    render(<ExitPinOverlay restaurantId="RID" onExit={onExit} onClose={onClose} />);

    enterPin('4821');

    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
    expect(postMock).toHaveBeenCalledWith(
      '/public/restaurants/RID/kiosk/verify-exit-pin',
      { pin: '4821' }
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('does not call onExit for a wrong pin, shows the error state, and clears the entry', async () => {
    postMock.mockResolvedValue({ data: { ok: false } });
    const onExit = vi.fn();
    render(<ExitPinOverlay restaurantId="RID" onExit={onExit} onClose={vi.fn()} />);

    enterPin('0000');

    await waitFor(() => expect(screen.getByTestId('kiosk-exitpin-error')).toBeInTheDocument());
    expect(onExit).not.toHaveBeenCalled();

    // entry cleared — every pin dot is back to empty
    screen.getAllByTestId(/kiosk-exitpin-dot-\d/).forEach((dot) => {
      expect(dot.textContent).toBe('');
    });

    // pad is usable again for a fresh attempt
    postMock.mockResolvedValue({ data: { ok: true } });
    enterPin('4821');
    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(1));
  });

  it('fails closed (does not call onExit) when the verify request errors', async () => {
    postMock.mockRejectedValue(new Error('network down'));
    const onExit = vi.fn();
    render(<ExitPinOverlay restaurantId="RID" onExit={onExit} onClose={vi.fn()} />);

    enterPin('1234');

    await waitFor(() => expect(screen.getByTestId('kiosk-exitpin-error')).toBeInTheDocument());
    expect(onExit).not.toHaveBeenCalled();
  });

  it('calls onClose without verifying when cancel is tapped', () => {
    const onExit = vi.fn();
    const onClose = vi.fn();
    render(<ExitPinOverlay restaurantId="RID" onExit={onExit} onClose={onClose} />);

    fireEvent.click(screen.getByTestId('kiosk-exitpin-cancel'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(postMock).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
  });
});

const kioskConfig = {
  enabled: true,
  paymentMode: 'counter',
  orderTypes: { dineIn: true, takeaway: true },
  askName: true,
  askPhone: true,
  autoResetSeconds: 15,
};

vi.mock('../useKioskConfig.js', () => ({
  useKioskConfig: vi.fn(() => ({ config: kioskConfig, loading: false, error: null })),
}));

vi.mock('../useKioskMenu.js', () => ({
  useKioskMenu: vi.fn(() => ({ categories: [], itemsByCategory: {}, loading: false, error: null })),
}));

describe('KioskApp corner long-press exit gesture', () => {
  let KioskApp;
  let MemoryRouter;
  let Routes;
  let Route;

  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    ({ MemoryRouter, Routes, Route } = await import('react-router-dom'));
    KioskApp = (await import('../KioskApp.jsx')).default;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function renderKioskApp() {
    return render(
      <MemoryRouter initialEntries={['/r/RID/kiosk']}>
        <Routes>
          <Route path="/r/:restaurantId/kiosk" element={<KioskApp />} />
        </Routes>
      </MemoryRouter>
    );
  }

  it('opens the exit-pin overlay after holding the corner hotspot for 3s', async () => {
    renderKioskApp();
    const hotspot = await screen.findByTestId('kiosk-exit-hotspot');
    expect(screen.queryByTestId('kiosk-exitpin-overlay')).toBeNull();

    fireEvent.pointerDown(hotspot);
    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(screen.getByTestId('kiosk-exitpin-overlay')).toBeInTheDocument();
  });

  it('does not open the overlay when the press is released before 3s', async () => {
    renderKioskApp();
    const hotspot = await screen.findByTestId('kiosk-exit-hotspot');

    fireEvent.pointerDown(hotspot);
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    fireEvent.pointerUp(hotspot);
    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(screen.queryByTestId('kiosk-exitpin-overlay')).toBeNull();
  });

  // Regression (Benne Podi Ahmedabad, 2026-10-02): the hold only worked on the
  // attract screen — every later screen's sticky header sat on top of the
  // corner. The hold is now watched on the window, so pressing whatever is in
  // the corner (here: the header's Back arrow) for 3s opens the pad...
  it('opens the pad from the order-type screen, holding the header corner (Back arrow) for 3s', async () => {
    renderKioskApp();
    fireEvent.click(await screen.findByTestId('kiosk-attract'));
    fireEvent.click(await screen.findByTestId('order-type-dine-in'));
    const back = await screen.findByTestId('kiosk-header-back');

    fireEvent.pointerDown(back, { clientX: 20, clientY: 20 });
    act(() => { vi.advanceTimersByTime(3000); });

    expect(screen.getByTestId('kiosk-exitpin-overlay')).toBeInTheDocument();
  });

  // ...while an ordinary tap on Back still just goes back.
  it('a quick tap on the corner Back arrow still navigates and opens nothing', async () => {
    renderKioskApp();
    fireEvent.click(await screen.findByTestId('kiosk-attract'));
    fireEvent.click(await screen.findByTestId('order-type-takeaway'));
    const back = await screen.findByTestId('kiosk-header-back');

    fireEvent.pointerDown(back, { clientX: 20, clientY: 20 });
    fireEvent.pointerUp(back, { clientX: 20, clientY: 20 });
    fireEvent.click(back);
    act(() => { vi.advanceTimersByTime(3500); });

    expect(await screen.findByTestId('kiosk-order-type-screen')).toBeInTheDocument();
    expect(screen.queryByTestId('kiosk-exitpin-overlay')).toBeNull();
  });

  it('a press that starts outside the corner never opens the pad', async () => {
    renderKioskApp();
    const attract = await screen.findByTestId('kiosk-attract');
    fireEvent.pointerDown(attract, { clientX: 400, clientY: 300 });
    act(() => { vi.advanceTimersByTime(3500); });
    expect(screen.queryByTestId('kiosk-exitpin-overlay')).toBeNull();
  });
});
