import { whatsappGateway } from './gateway.js';
import { PLATFORM_INSTANCE_KEY } from './instanceKey.js';

let _send = (args) => whatsappGateway.whatsappSend(args);
export function __setGatewaySend(fn) { _send = fn; }

export async function deliverPulse(restaurant, formattedText) {
  const phone = restaurant?.owner?.phone;
  if (!phone) return { status: 'blocked', reason: 'no_owner_phone' };
  return _send({
    instanceKey: PLATFORM_INSTANCE_KEY,
    restaurantId: restaurant._id,
    to: phone,
    kind: 'text',
    payload: { text: formattedText },
  });
}
