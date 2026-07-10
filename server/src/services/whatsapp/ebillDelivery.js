import { whatsappGateway } from './gateway.js';
import { instanceKeyFor } from './instanceKey.js';

let _send = (args) => whatsappGateway.whatsappSend(args);
let _isSafeMode = (instanceKey) => whatsappGateway.isInSafeMode(instanceKey);
export function __setGatewaySend(fn) { _send = fn; }
export function __setSafeModeCheck(fn) { _isSafeMode = fn; }

export async function sendEbillWhatsApp({ restaurant, customerPhone, pdfBuffer, invoiceNumber, total = null }) {
  if (!restaurant?.settings?.whatsapp?.ebillEnabled) return { status: 'blocked', reason: 'ebill_disabled' };
  if (!customerPhone) return { status: 'blocked', reason: 'no_phone' };
  const instanceKey = instanceKeyFor(restaurant);
  const name = restaurant.name || 'us';

  // New-number safe mode: send a lightweight TEXT bill instead of a PDF document —
  // a document from a cold, un-warmed number is a higher ban risk than plain text.
  let safe = false;
  try { safe = await _isSafeMode(instanceKey); } catch { safe = false; }
  if (safe) {
    const amt = total != null && Number.isFinite(Number(total)) ? ` Total ₹${Math.round(Number(total))}.` : '';
    const text = `Thanks for visiting ${name}! Bill ${invoiceNumber || ''}.${amt} A detailed invoice will follow soon.`.replace(/\s+/g, ' ').trim();
    return _send({ instanceKey, restaurantId: restaurant._id, to: customerPhone, kind: 'text', payload: { text } });
  }

  return _send({
    instanceKey,
    restaurantId: restaurant._id,
    to: customerPhone,
    kind: 'document',
    payload: {
      buffer: pdfBuffer,
      fileName: `${invoiceNumber || 'bill'}.pdf`,
      caption: `Your bill ${invoiceNumber || ''} from ${name}`.trim(),
    },
  });
}
