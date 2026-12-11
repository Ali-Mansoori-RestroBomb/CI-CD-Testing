/**
 * B5.1 (#210) — the subscription that connects the WhatsApp socket to Chotu.
 *
 * `sessionManager` emits one `inbound` per readable message; this decides
 * whether Chotu should hear it at all, and never lets a handler failure reach
 * the socket's event loop.
 *
 * Only the PLATFORM number is Chotu's. A restaurant's own linked number carries
 * e-bills to CUSTOMERS, and a customer replying "4" to their bill is talking
 * about their food, not about the owner's day — reading that as a day score
 * would be both wrong and invisible.
 */
import { PLATFORM_INSTANCE_KEY } from '../whatsapp/instanceKey.js';
import { whatsappGateway } from '../whatsapp/gateway.js';
import { handleInbound } from './inbound.js';

const TAG = '[chotu-inbound]';

/**
 * @returns {() => void} unsubscribe (used by tests and shutdown)
 */
export function startChotuInbound({
  bus = whatsappGateway, handle = handleInbound, log = console.error,
} = {}) {
  const onInbound = ({ instanceKey, message }) => {
    if (instanceKey !== PLATFORM_INSTANCE_KEY) return;
    Promise.resolve(handle({ id: message.id, phone: message.phone, text: message.text }))
      .catch((e) => log(TAG, `handler failed: ${e?.message || e}`));
  };
  bus.on('inbound', onInbound);
  return () => bus.off('inbound', onInbound);
}
