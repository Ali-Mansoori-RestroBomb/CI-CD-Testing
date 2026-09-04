// The consumer half of offline auto-KOT. The producer (offlineOutbox) announces every
// offline punch; this module decides whether anything may print, and by which route.
//
// The route is the point. `dispatchPrint` is the MANUAL path and is right to fall
// through to Web Bluetooth or the system print dialog when the hub cannot take a job —
// a person clicked, so a person is there to answer the pairing prompt. An AUTOMATIC
// print has nobody, and falling through would put a Bluetooth pairing dialog over the
// till on every single punch during an outage. That is exactly the cost Phase 1 weighed
// when it made offline printing manual, so this path must reach the hub relay or give up.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { isHubOriginMock, tryHubPrintMock, readCacheMock } = vi.hoisted(() => ({
  isHubOriginMock: vi.fn(() => true),
  tryHubPrintMock: vi.fn(async () => true),
  readCacheMock: vi.fn(async () => ({ settings: { printerType: 'agent' } })),
}));

vi.mock('../hubOrigin.js', () => ({ isHubOrigin: (...a) => isHubOriginMock(...a) }));
vi.mock('../offlineCache.js', () => ({ readCache: (...a) => readCacheMock(...a) }));
// Only the hub-only export is stubbed. If the implementation ever reaches for
// `dispatchPrint` instead, this mock does not provide it and the test fails loudly —
// which is the regression worth catching, because dispatchPrint is the one that can
// open a pairing dialog.
vi.mock('../printDispatcher.js', () => ({
  printThroughHubOnly: (...a) => tryHubPrintMock(...a),
}));

import { printQueuedOrderKot } from '../offlinePrint.js';

const order = { _id: 'tmp-1', offlineRef: 'C-4', items: [{ menuItemId: 'm1', quantity: 1 }] };

beforeEach(() => {
  vi.clearAllMocks();
  isHubOriginMock.mockReturnValue(true);
  tryHubPrintMock.mockResolvedValue(true);
  readCacheMock.mockResolvedValue({ settings: { printerType: 'agent' } });
});

describe('offline auto-KOT — the consumer prints through the hub relay only', () => {
  it('prints a KOT through the hub for a punch made on the hub', async () => {
    expect(await printQueuedOrderKot(order)).toBe(true);
    expect(tryHubPrintMock).toHaveBeenCalledTimes(1);
    const arg = tryHubPrintMock.mock.calls[0][0];
    expect(arg.type).toBe('kot');
    expect(arg.order.offlineRef).toBe('C-4');
  });

  it('declines off the hub, where printing needs a gesture', async () => {
    // Phase 1 device-only offline, live on 25 stores. Untouched by this fix.
    isHubOriginMock.mockReturnValue(false);
    expect(await printQueuedOrderKot(order)).toBe(false);
    expect(tryHubPrintMock).not.toHaveBeenCalled();
  });

  it('declines when the outlet prints through the browser dialog', async () => {
    // 'browser_print' would open the system print dialog on every punch.
    readCacheMock.mockResolvedValue({ settings: { printerType: 'browser_print' } });
    expect(await printQueuedOrderKot(order)).toBe(false);
    expect(tryHubPrintMock).not.toHaveBeenCalled();
  });

  it('declines when the outlet does not print at all', async () => {
    readCacheMock.mockResolvedValue({ settings: { printerType: 'none' } });
    expect(await printQueuedOrderKot(order)).toBe(false);
    expect(tryHubPrintMock).not.toHaveBeenCalled();
  });

  it('respects the shop turning KOTs off', async () => {
    readCacheMock.mockResolvedValue({ settings: { printerType: 'agent', kot: { enabled: false } } });
    expect(await printQueuedOrderKot(order)).toBe(false);
    expect(tryHubPrintMock).not.toHaveBeenCalled();
  });

  it('a jammed printer never breaks the punch that triggered it', async () => {
    tryHubPrintMock.mockRejectedValue(new Error('printer offline'));
    await expect(printQueuedOrderKot(order)).resolves.toBe(false);
  });

  it('survives having no cached restaurant to read settings from', async () => {
    readCacheMock.mockResolvedValue(null);
    await expect(printQueuedOrderKot(order)).resolves.toBe(false);
  });
});
