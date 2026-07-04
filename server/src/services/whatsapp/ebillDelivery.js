import { whatsappGateway } from './gateway.js';
import { instanceKeyFor } from './instanceKey.js';

let _send = (args) => whatsappGateway.whatsappSend(args);
export function __setGatewaySend(fn) { _send = fn; }

export async function sendEbillWhatsApp({ restaurant, customerPhone, pdfBuffer, invoiceNumber }) {
  if (!restaurant?.settings?.whatsapp?.ebillEnabled) return { status: 'blocked', reason: 'ebill_disabled' };
  if (!customerPhone) return { status: 'blocked', reason: 'no_phone' };
  return _send({
    instanceKey: instanceKeyFor(restaurant),
    restaurantId: restaurant._id,
    to: customerPhone,
    kind: 'document',
    payload: {
      buffer: pdfBuffer,
      fileName: `${invoiceNumber || 'bill'}.pdf`,
      caption: `Your bill ${invoiceNumber || ''} from ${restaurant.name || ''}`.trim(),
    },
  });
}
