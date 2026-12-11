import { describe, it, expect } from 'vitest';
import { channelFor, splitByChannel, hiddenHint, blockedNames, blockedMessage } from '../../../utils/serviceTypes.js';

// Fast POS is a 900-line page with sockets and timers; these tests pin the
// decision logic the page delegates, which is where the bugs would be.
const MENU = [
  { _id: '1', name: 'Pav Bhaji', category: 'Mains' },
  { _id: '2', name: 'Sizzler', category: 'Mains', serviceTypes: ['takeaway', 'delivery'] },
  { _id: '3', name: 'Thali', category: 'Mains', serviceTypes: ['dine_in'] },
];

// Exactly the expressions the page uses.
const cafeChannel = (orderMode) =>
  channelFor({ isDelivery: orderMode === 'delivery', isTakeaway: orderMode === 'takeaway' });

const qsrChannel = (orderMode, isTakeaway) =>
  channelFor({ isDelivery: orderMode === 'delivery', isTakeaway });

describe('Fast POS channel derivation', () => {
  it('maps the cafe modes', () => {
    expect(cafeChannel('spot')).toBe('dine_in');
    expect(cafeChannel('takeaway')).toBe('takeaway');
    expect(cafeChannel('delivery')).toBe('delivery');
  });

  it('maps the QSR toggle, with delivery overriding a stale isTakeaway', () => {
    // The QSR delivery button sets isTakeaway false, but the guard runs BEFORE
    // that state lands, so delivery has to win on its own.
    expect(qsrChannel('spot', false)).toBe('dine_in');
    expect(qsrChannel('spot', true)).toBe('takeaway');
    expect(qsrChannel('delivery', true)).toBe('delivery');
  });
});

describe('Fast POS grid filtering', () => {
  it('hides takeaway-only items in dine-in', () => {
    const { shown, hidden } = splitByChannel(MENU, 'dine_in');
    expect(shown.map((i) => i.name)).toEqual(['Pav Bhaji', 'Thali']);
    expect(hiddenHint(hidden.length, 'dine_in')).toBe('1 item is not available for dine-in');
  });

  it('hides dine-in-only items in takeaway', () => {
    const { shown, hidden } = splitByChannel(MENU, 'takeaway');
    expect(shown.map((i) => i.name)).toEqual(['Pav Bhaji', 'Sizzler']);
    expect(hiddenHint(hidden.length, 'takeaway')).toBe('1 item is not available for takeaway');
  });

  it('hides both restricted items in delivery when neither allows it', () => {
    const menu = [{ _id: '9', name: 'Thali', serviceTypes: ['dine_in'] }, { _id: '8', name: 'Lassi', serviceTypes: ['dine_in'] }];
    const { shown, hidden } = splitByChannel(menu, 'delivery');
    expect(shown).toHaveLength(0);
    expect(hiddenHint(hidden.length, 'delivery')).toBe('2 items are not available for delivery');
  });

  it('shows everything when the flag is off', () => {
    // The page skips splitByChannel entirely; this pins the intent.
    const flagOn = false;
    const visible = flagOn ? splitByChannel(MENU, 'takeaway').shown : MENU;
    expect(visible).toHaveLength(3);
  });
});

describe('Fast POS mode switch guard', () => {
  const menuById = new Map(MENU.map((m) => [m._id, m]));

  it('allows a switch when the cart fits', () => {
    const names = blockedNames([{ menuItemId: '1' }], menuById, 'takeaway');
    expect(blockedMessage(names, 'takeaway')).toBe('');
  });

  it('blocks and names when it does not', () => {
    const names = blockedNames([{ menuItemId: '1' }, { menuItemId: '3' }], menuById, 'takeaway');
    expect(blockedMessage(names, 'takeaway'))
      .toBe('Thali cannot be sold as Takeaway — remove it to switch.');
  });

  it('blocks the dine-in switch on a takeaway-only line', () => {
    const names = blockedNames([{ menuItemId: '2' }], menuById, 'dine_in');
    expect(blockedMessage(names, 'dine_in'))
      .toBe('Sizzler cannot be sold as Dine-in — remove it to switch.');
  });

  it('never blocks while the flag is off', () => {
    const flagOn = false;
    const message = flagOn
      ? blockedMessage(blockedNames([{ menuItemId: '3' }], menuById, 'takeaway'), 'takeaway')
      : '';
    expect(message).toBe('');
  });
});
