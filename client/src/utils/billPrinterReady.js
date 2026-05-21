/**
 * True when Settings allow either silent (agent) or click-to-print
 * (bluetooth, browser_print) session-bill printing for this dashboard
 * session. Returns false only when explicitly disabled or on a stale
 * legacy enum value that hasn't been migrated yet.
 */
export function isSessionBillPrinterReady(settings) {
  const type = settings?.printerType;
  if (!type || type === 'none') return false;
  if (type === 'agent') return true;
  if (type === 'bluetooth') return true;
  if (type === 'browser_print') return true;
  // Legacy values (lan/usb/local/network/browser) — treat as not-ready
  // until the merchant migrates to one of the new modes.
  return false;
}
