/** True when Settings allow server-side session bill print (table map, manage bill). */
export function isSessionBillPrinterReady(settings) {
  if (!settings) return false;
  const type = settings.printerType;
  if (type === 'network') return String(settings.printerUrl || '').trim().length > 0;
  if (type === 'lan') return String(settings.lanPrinterIp || '').trim().length > 0;
  if (type === 'usb' || type === 'local' || type === 'browser') return true;
  return false;
}
