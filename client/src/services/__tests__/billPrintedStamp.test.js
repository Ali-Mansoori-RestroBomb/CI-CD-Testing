import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * dispatchPrint has six print routes and only one of them reaches the server, so
 * the "bill printed" bookkeeping is reported from the dispatcher itself.
 */
const getAgentStatus = vi.fn();
const reportBillPrinted = vi.fn();
const printOrderReceiptViaBrowser = vi.fn();
const printInvoiceViaBrowser = vi.fn();

vi.mock('../../api/printAgent.js', () => ({ getAgentStatus: (...a) => getAgentStatus(...a) }));
vi.mock('../../api/spotmap.js', () => ({ reportBillPrinted: (...a) => reportBillPrinted(...a) }));
vi.mock('../bluetoothPrinter.js', () => ({
  printEscPosViaBluetooth: vi.fn(),
  isBluetoothSupported: () => false,
}));
vi.mock('../browserPrinter.js', () => ({
  printOrderReceiptViaBrowser: (...a) => printOrderReceiptViaBrowser(...a),
  printInvoiceViaBrowser: (...a) => printInvoiceViaBrowser(...a),
}));
vi.mock('../logoPrint.js', () => ({ withLogoPrint: async (r) => r }));
vi.mock('../../api/axiosInstance.js', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../../store/connectionStore.js', () => ({
  useConnectionStore: { getState: () => ({ online: true }) },
}));
vi.mock('../escpos/kot.js', () => ({ buildKotBytes: () => new Uint8Array([1]) }));
vi.mock('../escpos/bill.js', () => ({
  buildBillBytes: () => new Uint8Array([2]),
  buildSessionBillBytes: () => new Uint8Array([3]),
}));
vi.mock('../hubOrigin.js', () => ({ isHubOrigin: () => false }));

const restaurant = { _id: 'r1', settings: { printerType: 'browser_print' } };
const order = { _id: 'o1', tableId: 't-order', items: [] };
const bill = { tableId: 't-bill', sessionId: 's1', orders: [{ _id: 'o1' }] };

let dispatchPrint;
beforeEach(async () => {
  vi.clearAllMocks();
  reportBillPrinted.mockResolvedValue({ ok: true, stamped: true });
  vi.resetModules();
  ({ dispatchPrint } = await import('../printDispatcher.js'));
});

describe('dispatchPrint reports a printed bill', () => {
  it('calls reportBillPrinted after a successful invoice print, with bill.tableId', async () => {
    const out = await dispatchPrint({ restaurant, bill, type: 'invoice' });
    expect(out.dispatchedVia).toBe('browser-print');
    expect(reportBillPrinted).toHaveBeenCalledWith('r1', 't-bill');
  });

  it('calls reportBillPrinted for type "bill" using order.tableId', async () => {
    await dispatchPrint({ restaurant, order, type: 'bill' });
    expect(reportBillPrinted).toHaveBeenCalledWith('r1', 't-order');
  });

  it('does not call it for type "kot"', async () => {
    await dispatchPrint({ restaurant, order, type: 'kot' });
    expect(reportBillPrinted).not.toHaveBeenCalled();
  });

  it('does not call it when neither bill.tableId nor order.tableId is present', async () => {
    await dispatchPrint({ restaurant, order: { _id: 'o2', items: [] }, type: 'bill' });
    expect(reportBillPrinted).not.toHaveBeenCalled();
  });

  it('still resolves normally, with the same result, when reportBillPrinted rejects', async () => {
    reportBillPrinted.mockRejectedValue(new Error('boom'));
    const out = await dispatchPrint({ restaurant, order, type: 'bill' });
    expect(out).toEqual({ dispatchedVia: 'browser-print', message: 'Opened system print dialog' });
    expect(reportBillPrinted).toHaveBeenCalledTimes(1);
  });

  it('does not call it when the print itself throws', async () => {
    printOrderReceiptViaBrowser.mockImplementation(() => { throw new Error('popup blocked'); });
    await expect(dispatchPrint({ restaurant, order, type: 'bill' })).rejects.toThrow('popup blocked');
    expect(reportBillPrinted).not.toHaveBeenCalled();
  });
});
