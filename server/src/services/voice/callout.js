/**
 * Build the spoken next-item callout text (Hinglish, code-mixed) for an order.
 * Pure string builder — the actual TTS is done by a VoiceProvider.synthesize(...).
 */
function destinationOf(order) {
  if (order?.tableNumber != null) return `table ${order.tableNumber}`;
  if (order?.tokenNumber != null) return `token ${order.tokenNumber}`;
  if (order?.orderNumber) return `order ${order.orderNumber}`;
  return '';
}

export function buildCallout(order, { lang = 'hinglish' } = {}) {
  void lang; // single dialect for now; kept for future English/regional variants
  const dest = destinationOf(order);
  const items = (order?.items || [])
    .filter((it) => it && it.name && it.quantity > 0)
    .map((it) => `${it.quantity} ${it.name}`);

  if (items.length === 0) return dest ? `Next — ${dest}` : 'Next';

  const itemsText =
    items.length === 1
      ? items[0]
      : `${items.slice(0, -1).join(', ')} aur ${items[items.length - 1]}`;

  return `Next — ${itemsText} banao${dest ? `, ${dest}` : ''}`;
}
