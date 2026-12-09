// The kitchen gets no ticket during an outage unless the CLIENT prints one: online the
// server does it (every printOrderReceipt site also calls printOrderKOT), and offline
// there is no server. That auto-print was written on 2026-07-05 and was dead on arrival
// — `offlinePrint.js` listened for `rb-offline-order-queued`, nothing ever dispatched it,
// and the module was never imported so the listener never even registered. Jalaram
// reported "prints are not coming" offline on 2026-09-04.
//
// These pin the producer half (the outbox fires the event) and the guard that keeps
// Phase 1 stores untouched. The consumer half is offlineAutoKotConsumer.test.js.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { idbSetMock, isHubOriginMock, postOpToHubMock } = vi.hoisted(() => ({
  idbSetMock: vi.fn(async () => {}),
  isHubOriginMock: vi.fn(() => false),
  postOpToHubMock: vi.fn(async () => null),
}));

vi.mock('../offlineDb.js', () => ({
  idbSet: (...a) => idbSetMock(...a),
  idbAll: async () => [],
  idbDel: async () => {},
}));
vi.mock('../offlineDevice.js', () => ({ getDeviceId: () => 'dev-1' }));
vi.mock('../offlineDeviceLabel.js', () => ({ nextOfflineRef: async () => null }));
vi.mock('../../utils/businessDay.js', () => ({ businessToday: () => '2026-09-04' }));
vi.mock('../offlineCache.js', () => ({ readCache: async () => null }));
vi.mock('../hubOrigin.js', () => ({ isHubOrigin: (...a) => isHubOriginMock(...a) }));
vi.mock('../hubOps.js', async () => {
  const actual = await vi.importActual('../hubOps.js');
  return { postOpToHub: (...a) => postOpToHubMock(...a), HubRefused: actual.HubRefused };
});
vi.mock('../../store/connectionStore.js', () => ({
  useConnectionStore: { getState: () => ({ setUnsyncedCount: vi.fn(), setStuckCount: vi.fn() }) },
}));

import { queueWrite } from '../offlineOutbox.js';

const punch = () => ({
  method: 'post',
  url: '/restaurants/r1/orders/manual',
  data: { orderType: 'dine_in', items: [{ menuItemId: 'm1', quantity: 2, price: 260 }] },
});

let heard;
const listener = (e) => heard.push(e);

beforeEach(() => {
  vi.clearAllMocks();
  heard = [];
  window.addEventListener('rb-offline-order-queued', listener);
  isHubOriginMock.mockReturnValue(false);
  postOpToHubMock.mockResolvedValue(null);
});
afterEach(() => window.removeEventListener('rb-offline-order-queued', listener));

describe('offline auto-KOT — the outbox announces a punch so it can be printed', () => {
  it('announces a hub punch, carrying the reference the slip has to show', async () => {
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockResolvedValue({ seq: 1, clientOpId: 'x', ref: 'C-4' });

    await queueWrite(punch());

    expect(heard).toHaveLength(1);
    const order = heard[0].detail.order;
    // The ref matters as much as the event: a ticket with no identifier cannot be
    // matched to a customer, which is the whole reason the hub assigns one.
    expect(order.offlineRef).toBe('C-4');
    expect(order.items).toHaveLength(1);
  });

  it('announces off the hub too — the event means what its name says', async () => {
    // Phase 1 device-only offline still QUEUED an order, so the announcement is true.
    // Whether anything may print off the hub is the CONSUMER's call, and it declines —
    // see offlineAutoKotConsumer.test.js. Keeping that decision in one place (the
    // printer, where the Web Bluetooth pairing-dialog reasoning actually lives) beats
    // splitting it across a producer that half-announces and a consumer that re-checks.
    isHubOriginMock.mockReturnValue(false);

    await queueWrite(punch());

    expect(heard).toHaveLength(1);
    expect(idbSetMock).toHaveBeenCalled();
  });

  it('stays silent for a settle — a KOT is the ticket for a NEW order', async () => {
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockResolvedValue({ seq: 2, clientOpId: 'y' });

    await queueWrite({ method: 'post', url: '/restaurants/r1/orders/o1/settle', data: {} });

    expect(heard).toHaveLength(0);
  });

  it('announces even when the hub post fell back to IndexedDB', async () => {
    // The hub was unreachable for the OP, so the punch went to the local outbox. The
    // printers may still be fine — the hub owns them and this device merely failed to
    // reach it once. Announcing costs nothing if the print also fails, and a silent
    // kitchen is the failure being fixed.
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockResolvedValue(null);

    await queueWrite(punch());

    expect(heard).toHaveLength(1);
    expect(idbSetMock).toHaveBeenCalled();
  });
});
