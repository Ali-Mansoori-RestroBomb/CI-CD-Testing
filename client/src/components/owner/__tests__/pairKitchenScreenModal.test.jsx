import { render, screen, act, fireEvent } from '@testing-library/react';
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

/**
 * The modal opens on the name step now — the label is written onto the pairing
 * session, so it has to be chosen before the code exists. Most tests do not care
 * about the name, so this is the "just get me a code" path: submit the form
 * empty, which is the single Enter keypress an operator who does not want to
 * name the screen actually makes.
 */
async function getACode(deviceLabel = '') {
  if (deviceLabel) {
    fireEvent.change(screen.getByLabelText(/name this screen/i), { target: { value: deviceLabel } });
  }
  fireEvent.click(screen.getByRole('button', { name: /get a pairing code/i }));
  await flush();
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
    await getACode();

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
    await getACode();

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
    await getACode();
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

    // Before the code, not after — the point of the warning is that nobody walks
    // to a wall with a code for a screen that will show nothing.
    expect(screen.getByText(/kot only|kitchen display is off/i)).toBeInTheDocument();
  });

  it('does not warn when the outlet actually has a kitchen display', async () => {
    startKdsPairing.mockResolvedValue({
      pairingId: 'p1', shortCode: 'ABC-123', expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    listKdsDevices.mockResolvedValue({ devices: [], total: 0 });

    render(<PairKitchenScreenModal open onClose={vi.fn()} onPaired={vi.fn()} restaurant={RESTAURANT} />);
    await flush();
    await getACode();

    expect(screen.queryByText(/kitchen display is off/i)).not.toBeInTheDocument();
  });

  /**
   * The label is the only thing that tells two TVs in one kitchen apart in the
   * dashboard list, and it can only be set here: it is written onto the
   * PairingSession and copied to the device when the TV claims the code.
   */
  it('sends the name the operator typed to the server', async () => {
    startKdsPairing.mockResolvedValue({
      pairingId: 'p1', shortCode: 'ABC-123', expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    listKdsDevices.mockResolvedValue({ devices: [], total: 0 });

    render(<PairKitchenScreenModal open onClose={vi.fn()} onPaired={vi.fn()} restaurant={RESTAURANT} />);
    await flush();
    await getACode('  Pass TV  ');

    expect(startKdsPairing).toHaveBeenCalledWith('Pass TV');
    expect(screen.getByText('Pass TV')).toBeInTheDocument();
  });

  // Naming is optional. An empty field must not send an empty string, which the
  // server would take as a label and store instead of falling back to its default.
  it('sends no name at all when the operator just presses on', async () => {
    startKdsPairing.mockResolvedValue({
      pairingId: 'p1', shortCode: 'ABC-123', expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    listKdsDevices.mockResolvedValue({ devices: [], total: 0 });

    render(<PairKitchenScreenModal open onClose={vi.fn()} onPaired={vi.fn()} restaurant={RESTAURANT} />);
    await flush();
    await getACode();

    expect(startKdsPairing).toHaveBeenCalledWith(undefined);
  });

  // A code is a scarce, 10-minute, single-claim resource. Asking for one before
  // the operator has said go would burn it while they are still typing a name.
  it('asks for no code until the operator submits the name step', async () => {
    startKdsPairing.mockResolvedValue({
      pairingId: 'p1', shortCode: 'ABC-123', expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    listKdsDevices.mockResolvedValue({ devices: [], total: 0 });

    render(<PairKitchenScreenModal open onClose={vi.fn()} onPaired={vi.fn()} restaurant={RESTAURANT} />);
    await flush();

    expect(startKdsPairing).not.toHaveBeenCalled();
    expect(screen.queryByText('ABC-123')).not.toBeInTheDocument();
  });

  it('surfaces a refusal from the server instead of hanging on the name step', async () => {
    startKdsPairing.mockRejectedValue({
      response: { data: { error: 'Kitchen screens are not enabled for this restaurant' } },
    });
    listKdsDevices.mockResolvedValue({ devices: [], total: 0 });

    render(<PairKitchenScreenModal open onClose={vi.fn()} onPaired={vi.fn()} restaurant={RESTAURANT} />);
    await flush();
    await getACode();

    expect(screen.getByText(/not enabled for this restaurant/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /get a pairing code/i })).not.toBeDisabled();
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <PairKitchenScreenModal open={false} onClose={vi.fn()} onPaired={vi.fn()} restaurant={RESTAURANT} />
    );
    expect(container.firstChild).toBeNull();
  });
});
