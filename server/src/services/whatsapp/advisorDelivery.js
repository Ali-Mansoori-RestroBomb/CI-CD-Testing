import { whatsappGateway } from './gateway.js';
import { PLATFORM_INSTANCE_KEY } from './instanceKey.js';
import { brain } from '../brainClient.js';

let _send = (args) => whatsappGateway.whatsappSend(args);
export function __setGatewaySend(fn) { _send = fn; }

let _advisor = (rid) => brain.advisor(rid);
export function __setAdvisorForTest(fn) { _advisor = fn; }

export function formatAdvisorWhatsApp(restaurantName, advisor) {
  const items = Array.isArray(advisor?.items) ? advisor.items.slice(0, 4) : [];
  const acknowledgments = Array.isArray(advisor?.acknowledgments) ? advisor.acknowledgments : [];
  if (!items.length && !acknowledgments.length) return null;

  const ackLines = acknowledgments.length
    ? [...acknowledgments.map((ack) => ack), '']
    : [];
  const itemLines = items.length
    ? items.map((it, i) => `${i + 1}. ${it.title}`)
    : [];
  const awarenessLines = advisor?.awareness?.summary
    ? [`🧠 Sling ne seekha: ${advisor.awareness.summary}`, '']
    : [];

  return [
    `🔔 *${restaurantName}* — aaj ye dekho:`,
    '',
    ...awarenessLines,
    ...ackLines,
    ...itemLines,
    '',
    'Dashboard pe ek tap mein action lo 👉',
  ].join('\n');
}

export async function deliverAdvisor(restaurant, formattedText) {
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

export async function sendAdvisorBrief(restaurant) {
  let advisor = null;
  try {
    advisor = await _advisor(restaurant._id.toString());
  } catch {
    return { status: 'skipped', reason: 'advisor_unavailable' };
  }
  const text = formatAdvisorWhatsApp(restaurant.name, advisor);
  if (!text) return { status: 'skipped', reason: 'no_items' };
  return deliverAdvisor(restaurant, text);
}
