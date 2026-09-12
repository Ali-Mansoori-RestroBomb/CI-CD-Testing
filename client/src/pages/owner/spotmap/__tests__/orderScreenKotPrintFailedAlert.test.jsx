// The captain-visible half of the kotPrintFailed fix (server: order.controller.js
// createManualOrder). When the server reports every routed KOT print genuinely
// failed, the order still saves — but the screen must tell the captain right away,
// not let it surface only when the kitchen never makes the food.
//
// Live incident: Jalaram Kathiyawadi, 2026-09-10, ~19:34-20:47 IST — 4 tables'
// orders saved with zero kitchen ticket during a network blip, discovered only
// after the fact by cross-referencing orders against print jobs.
//
// Props are SpotMapPage:705's, prop for prop, as in orderScreenSkipKotBehaviour.test.jsx.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const postMock = vi.fn();

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: {
    post: (...a) => postMock(...a),
    get: vi.fn(() => Promise.reject(new Error('no server in a test'))),
  },
}));
vi.mock('qrcode.react', () => ({ QRCodeSVG: () => <svg /> }));
vi.mock('../../../../api/spotmap.js', () => ({ getPendingWaitlistGuest: vi.fn(() => Promise.resolve(null)) }));

import OrderScreen from '../OrderScreen.jsx';

const menu = [
  { _id: 'm1', name: 'Fafda', price: 60, category: 'Snacks', isVeg: true, isAvailable: true },
];
const spotTarget = { tableId: 't1', label: 'Table 1', isAc: false };

function renderDineIn() {
  return render(
    <OrderScreen
      fullscreen={false}
      restaurantId="r1"
      target={spotTarget}
      menu={menu}
      favorites={menu}
      categoryColors={{}}
      fastOrderMode="both"
      fastKeys={{}}
      presetCharges={[]}
      offers={[]}
      restaurant={{ flags: {}, settings: { fastPos: {} } }}
      initialCart={[]}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
    />,
  );
}

const punchButton = () => {
  const b = screen.getAllByRole('button').find((x) => /^punch/i.test(x.textContent.trim()));
  if (!b) throw new Error('no Punch button: ' + screen.getAllByRole('button').map((x) => x.textContent.trim()).join(' | '));
  return b;
};

describe('dine-in punch screen — kotPrintFailed tells the captain immediately', () => {
  let alertSpy;

  beforeEach(() => {
    postMock.mockClear();
    window.location.hash = '';
    alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    alertSpy.mockRestore();
  });

  it('alerts the captain when the server reports kotPrintFailed', async () => {
    postMock.mockResolvedValueOnce({ data: { _id: 'ord1', tokenNumber: 4, kotPrintFailed: true } });
    renderDineIn();

    fireEvent.click(screen.getByText('Fafda'));
    fireEvent.click(punchButton());

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    expect(alertSpy.mock.calls[0][0]).toMatch(/kitchen ticket did not print/i);
  });

  it('does not alert on a normal punch (no kotPrintFailed field at all)', async () => {
    postMock.mockResolvedValueOnce({ data: { _id: 'ord2', tokenNumber: 5 } });
    renderDineIn();

    fireEvent.click(screen.getByText('Fafda'));
    fireEvent.click(punchButton());

    await waitFor(() => expect(postMock).toHaveBeenCalled());
    expect(alertSpy).not.toHaveBeenCalled();
  });
});
