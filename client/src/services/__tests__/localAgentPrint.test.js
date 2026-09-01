import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * During an outage an `agent`-mode outlet prints nothing.
 *
 * dispatchPrint asks the CLOUD whether an agent is connected, so when the
 * internet drops that question cannot be answered and the whole agent path is
 * abandoned — even though the agent is running on this very machine, connected
 * to the same LAN printers it always was. It then reaches for Web Bluetooth,
 * which these outlets do not have: 13 of the 17 stores that punched offline in
 * the last 30 days are agent-mode with LAN printers and no paired BT printer.
 * No KOT to the kitchen, no bill to the customer.
 *
 * The agent already runs an HTTP server on 127.0.0.1:19100. A browser on the
 * same machine may call it even from an HTTPS page — localhost is exempt from
 * mixed-content blocking, which a LAN IP is not.
 */
const getAgentStatus = vi.fn();
const printEscPosViaBluetooth = vi.fn();
const isBluetoothSupported = vi.fn(() => true);

vi.mock('../../api/printAgent.js', () => ({ getAgentStatus: (...a) => getAgentStatus(...a) }));
vi.mock('../bluetoothPrinter.js', () => ({
  printEscPosViaBluetooth: (...a) => printEscPosViaBluetooth(...a),
  isBluetoothSupported: (...a) => isBluetoothSupported(...a),
}));
vi.mock('../browserPrinter.js', () => ({
  printOrderReceiptViaBrowser: vi.fn(), printInvoiceViaBrowser: vi.fn(),
}));
vi.mock('../../api/axiosInstance.js', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../../store/connectionStore.js', () => ({
  useConnectionStore: { getState: () => ({ online: false }) },
}));
vi.mock('../escpos/kot.js', () => ({ buildKotBytes: () => new Uint8Array([27, 64, 75]) }));
vi.mock('../escpos/bill.js', () => ({
  buildBillBytes: () => new Uint8Array([27, 64, 66]),
  buildSessionBillBytes: () => new Uint8Array([27, 64, 83]),
}));

const restaurant = { _id: 'r1', settings: { printerType: 'agent' } };
const order = { _id: 'o1', orderNumber: 'ORD-0001', items: [] };

let dispatchPrint;
beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  ({ dispatchPrint } = await import('../printDispatcher.js'));
});
afterEach(() => { delete globalThis.fetch; });

describe('printing when the cloud is unreachable', () => {
  it('prints through the agent on this machine instead of giving up', async () => {
    getAgentStatus.mockRejectedValue(new Error('Network Error'));
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));

    const out = await dispatchPrint({ restaurant, order, type: 'kot', source: 'kot-offline' });

    expect(out.dispatchedVia).toBe('local-agent');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = globalThis.fetch.mock.calls[0];
    expect(url).toContain('127.0.0.1:19100');
    expect(JSON.parse(init.body).printerKey).toBe('kot');
    expect(printEscPosViaBluetooth).not.toHaveBeenCalled();
  });

  it('still falls back to Web Bluetooth when no agent runs on this machine', async () => {
    getAgentStatus.mockRejectedValue(new Error('Network Error'));
    globalThis.fetch = vi.fn(async () => { throw new Error('ECONNREFUSED'); });

    const out = await dispatchPrint({ restaurant, order, type: 'kot', source: 'kot-offline' });

    expect(out.dispatchedVia).toBe('web-bluetooth');
    expect(printEscPosViaBluetooth).toHaveBeenCalledTimes(1);
  });

  it('leaves the normal cloud path alone when the agent is reachable through the server', async () => {
    getAgentStatus.mockResolvedValue({ anyConnected: true });
    globalThis.fetch = vi.fn();

    const out = await dispatchPrint({ restaurant, order, type: 'kot', source: 'kot-reprint' });

    expect(out.dispatchedVia).toBe('agent');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
