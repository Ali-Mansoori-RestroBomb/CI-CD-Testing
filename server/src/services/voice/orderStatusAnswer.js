/**
 * "Table 4 ka order kahan hai, kitna time lagega."
 *
 * The captain walking to the pass to find this out is one of the most repeated
 * wasted trips in service. All the knowledge already exists — kdsPlan for the
 * tickets, predictEta for the time, prepStats for what cooking really takes —
 * so this only parses the question and shapes the answer.
 */

/**
 * Deliberately narrow: "table 4 ka order lena hai" is the ORDER-TAKING command
 * and must not be swallowed here, so a question word is required rather than
 * just a table number.
 */
const QUERY_RE = /\btable\s*(?:number\s*|no\.?\s*)?(\d{1,3})\b.*\b(kahan|kitna|kab|status|ready)\b/i;

export function parseOrderStatusQuery(transcript) {
  const m = QUERY_RE.exec(String(transcript || ''));
  if (!m) return null;
  return { tableNumber: Number(m[1]) };
}

export function answerOrderStatus({ order, remainingSec }) {
  const itemName = order?.items?.[0]?.name || 'Order';
  if (order?.status === 'ready' || !(remainingSec > 0)) {
    return { lineId: 'order_ready', params: { itemName, tableNumber: order?.tableNumber } };
  }
  // Round UP: promising early is worse than promising late, because the guest
  // starts counting from whatever number the captain repeats to them.
  return { lineId: 'eta_answer', params: { itemName, minutes: Math.ceil(remainingSec / 60) } };
}
