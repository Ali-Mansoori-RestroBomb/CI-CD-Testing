import { render, screen, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import PairKitchenScreenModal from '../PairKitchenScreenModal.jsx';

vi.mock('../../../api/printAgent.js', () => ({
  startKdsPairing: vi.fn(),
  listKdsDevices: vi.fn(),
}));

import { startKdsPairing, listKdsDevices } from '../../../api/printAgent.js';

// Restaurant with kitchen display ON (the common case — every existing outlet).
const RESTAURANT = { settings: { kitchen: { mode: 'kds' } } };
const KOT_ONLY_RESTAURANT = { settings: { kitchen: { mode: 'kot_only' } } };

/** Let pending microtasks (the async effects) resolve before asserting. */
async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('PairKitchenScreenModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the returned code and counts down toward expiry', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    startKdsPairing.mockResolvedValue({
      pairingId: 'p1', shortCode: 'ABC-123', expiresAt: new Date(now + 600_000).toISOString(),
    });
    listKdsDevices.mockResolvedValue({ devices: [], total: 0 });

    render(<PairKitchenScreenModal open onClose={vi.fn()} onPaired={vi.fn()} restaurant={RESTAURANT} />);
    await flush();

    expect(screen.getByText('ABC-123')).toBeInTheDocument();
    expect(screen.getByText(/expires in 10:00/i)).toBeInTheDocument();

    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.getByText(/expires in 9:00/i)).toBeInTheDocument();
  });

  it('says the code expired once its TTL passes, instead of counting into negative time', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    startKdsPairing.mockResolvedValue({
      pairingId: 'p1', shortCode: 'ABC-123', expiresAt: new Date(now + 5_000).toISOString(),
    });
    listKdsDevices.mockResolvedValue({ devices: [], total: 0 });

    render(<PairKitchenScreenModal open onClose={vi.fn()} onPaired={vi.fn()} restaurant={RESTAURANT} />);
    await flush();

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(screen.getByText(/expired/i)).toBeInTheDocument();
  });

  it('closes and reports paired once the screen arrives mid-poll, not before', async () => {
    vi.useFakeTimers();
    startKdsPairing.mockResolvedValue({
      pairingId: 'p1', shortCode: 'ABC-123', expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    // Call 1: initial count (before pairing starts) → 0.
    // Call 2: first poll tick → still 0 (screen hasn't shown up yet).
    // Call 3: second poll tick, 3s later → 1 (screen just claimed the code).
    let calls = 0;
    listKdsDevices.mockImplementation(() => {
      calls += 1;
      return Promise.resolve({ devices: [], total: calls >= 3 ? 1 : 0 });
    });
    const onPaired = vi.fn();
    const onClose = vi.fn();

    render(<PairKitchenScreenModal open onClose={onClose} onPaired={onPaired} restaurant={RESTAURANT} />);
    await flush();
    expect(onPaired).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(onPaired).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('warns that a kot_only outlet has no kitchen display for the screen to show', async () => {
    startKdsPairing.mockResolvedValue({
      pairingId: 'p1', shortCode: 'ABC-123', expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    listKdsDevices.mockResolvedValue({ devices: [], total: 0 });

    render(<PairKitchenScreenModal open onClose={vi.fn()} onPaired={vi.fn()} restaurant={KOT_ONLY_RESTAURANT} />);
    await flush();

    expect(screen.getByText(/kot only|kitchen display is off/i)).toBeInTheDocument();
  });

  it('does not warn when the outlet actually has a kitchen display', async () => {
    startKdsPairing.mockResolvedValue({
      pairingId: 'p1', shortCode: 'ABC-123', expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    listKdsDevices.mockResolvedValue({ devices: [], total: 0 });

    render(<PairKitchenScreenModal open onClose={vi.fn()} onPaired={vi.fn()} restaurant={RESTAURANT} />);
    await flush();

    expect(screen.queryByText(/kitchen display is off/i)).not.toBeInTheDocument();
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <PairKitchenScreenModal open={false} onClose={vi.fn()} onPaired={vi.fn()} restaurant={RESTAURANT} />
    );
    expect(container.firstChild).toBeNull();
  });
});
