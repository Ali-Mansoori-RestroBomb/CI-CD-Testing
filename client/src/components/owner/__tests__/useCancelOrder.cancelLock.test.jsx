import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useCancelOrder } from '../useCancelOrder.js';
import { cancelOrder } from '../../../api/orders.js';

vi.mock('../../../api/orders.js', () => ({ cancelOrder: vi.fn() }));

/**
 * settings.cancelLock — the outlet asks for a password on EVERY cancel, not
 * just settled ones, and restricts cancelling to owner and manager.
 * La Tinns, 2026-11-13.
 */
const reject = (status, data) => Object.assign(new Error('x'), { response: { status, data } });

describe('cancel lock responses', () => {
  const order = { _id: 'o1', status: 'served' };
  const setup = () => renderHook(() => useCancelOrder({ restaurantId: 'r1', onCancelled: vi.fn() }));

  beforeEach(() => vi.clearAllMocks());

  it('asks for a password when the outlet locks cancelling', async () => {
    cancelOrder.mockRejectedValueOnce(reject(423, { code: 'CANCEL_LOCKED', error: 'Enter your password to cancel.' }));
    const { result } = setup();
    act(() => result.current.open(order));
    await act(async () => { await result.current.confirm({ reason: 'other' }); });
    expect(result.current.needsPassword).toBe(true);
    expect(result.current.error).toMatch(/password/i);
  });

  it('says the password was wrong, and keeps the field up', async () => {
    cancelOrder.mockRejectedValueOnce(reject(423, { code: 'CANCEL_PASSWORD', error: 'Incorrect password.' }));
    const { result } = setup();
    act(() => result.current.open(order));
    await act(async () => { await result.current.confirm({ reason: 'other', password: 'nope' }); });
    expect(result.current.needsPassword).toBe(true);
    expect(result.current.error).toMatch(/incorrect/i);
  });

  it('does NOT offer a password box to someone whose role cannot cancel', async () => {
    // No password this cashier types will help; a field would only mislead them.
    cancelOrder.mockRejectedValueOnce(reject(403, {
      code: 'CANCEL_ROLE', error: 'Only the owner or a manager can cancel an order here.',
    }));
    const { result } = setup();
    act(() => result.current.open(order));
    await act(async () => { await result.current.confirm({ reason: 'other' }); });
    expect(result.current.needsPassword).toBe(false);
    expect(result.current.error).toMatch(/owner or a manager/i);
  });

  it('still handles the older settled-order 403 as before', async () => {
    cancelOrder.mockRejectedValueOnce(reject(403, { error: 'Password required to cancel a settled order' }));
    const { result } = setup();
    act(() => result.current.open(order));
    await act(async () => { await result.current.confirm({ reason: 'other' }); });
    expect(result.current.needsPassword).toBe(true);
    expect(result.current.error).toMatch(/settled/i);
  });

  it('a successful cancel still reports back', async () => {
    cancelOrder.mockResolvedValueOnce({ order: { _id: 'o1', status: 'cancelled' } });
    const onCancelled = vi.fn();
    const { result } = renderHook(() => useCancelOrder({ restaurantId: 'r1', onCancelled }));
    act(() => result.current.open(order));
    await act(async () => { await result.current.confirm({ reason: 'other', password: 'right' }); });
    expect(onCancelled).toHaveBeenCalledWith('o1', { _id: 'o1', status: 'cancelled' });
    expect(result.current.error).toBe('');
  });
});
