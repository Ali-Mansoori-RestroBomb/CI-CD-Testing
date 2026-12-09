// The behavioural half of the "Skip KOT" fix: punch twice and look at what the SECOND
// punch actually sends. The structural test next door pins that the reset exists; this
// one pins that it works, by driving the screen the way a captain does.
//
// Jalaram, 2026-09-04: KOTs printed from the main PC and not from the tablets. The main
// PC punches through TakeOrderPage, which has no "Skip KOT" control at all; the tablets
// punch through this screen, which has four of them and never put the toggle back. One
// tap therefore sent every later punch to the kitchen with no ticket — the order saved
// normally, `kotPrints` was simply empty, and no print job was ever queued.
//
// Props are SpotMapPage:705's, prop for prop, as in orderScreenCartHandoff.test.jsx.
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const postMock = vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 4 } }));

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
  { _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee', isVeg: true, isAvailable: true },
  { _id: 'm2', name: 'Croissant', price: 120, category: 'Bakery', isVeg: true, isAvailable: true },
];
const spotTarget = { tableId: 't1', label: 'Spot 5', isAc: false };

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

/** The punch payloads sent to /orders/manual, in order. */
const punchPayloads = () =>
  postMock.mock.calls
    .filter(([url]) => String(url).includes('/orders/manual'))
    .map(([, body]) => body);

/**
 * The "Skip KOT" control. This layout renders exactly one checkbox, with the label
 * "Skip KOT" beside it. Returning null when that stops being true makes the test fail
 * loudly rather than pass while exercising nothing.
 */
function skipKotToggle() {
  const boxes = document.querySelectorAll('input[type=checkbox]');
  return boxes.length === 1 && /skip\s*kot/i.test(document.body.textContent || '')
    ? boxes[0]
    : null;
}

const punchButton = () => {
  const b = screen.getAllByRole('button').find((x) => /^punch/i.test(x.textContent.trim()));
  if (!b) throw new Error('no Punch button: ' + screen.getAllByRole('button').map((x) => x.textContent.trim()).join(' | '));
  return b;
};

describe('dine-in punch screen — "Skip KOT" is per order, not per shift', () => {
  beforeEach(() => {
    postMock.mockClear();
    window.location.hash = '';
  });

  it('does not carry the flag into the next punch', async () => {
    renderDineIn();

    const toggle = skipKotToggle();
    // If the control is not reachable in this layout the test cannot prove anything —
    // say so rather than passing vacuously, which is the failure mode this whole
    // branch has been bitten by.
    expect(toggle, 'the Skip KOT control must be reachable to test it').toBeTruthy();

    // Punch one: kitchen deliberately skipped.
    fireEvent.click(screen.getByText('Cappuccino'));
    fireEvent.click(toggle);
    fireEvent.click(punchButton());
    await waitFor(() => expect(punchPayloads()).toHaveLength(1));
    expect(punchPayloads()[0].skipKot).toBe(true);

    // Punch two: a normal order. The kitchen must get this one.
    fireEvent.click(screen.getByText('Croissant'));
    fireEvent.click(punchButton());
    await waitFor(() => expect(punchPayloads()).toHaveLength(2));
    expect(punchPayloads()[1].skipKot).toBeUndefined();
  });
});
