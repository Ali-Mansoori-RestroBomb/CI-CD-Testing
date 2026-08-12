/**
 * Everything Chotu can say, split by where it is rendered.
 *
 * `device: true` lines are fixed phrases rendered ONCE with Bulbul and bundled
 * with the app: free at the point of use, instant, and they still work when the
 * kitchen wifi drops. Bundled Bulbul rather than the device's own TTS engine on
 * purpose — the cost is identical either way, but system TTS is a different,
 * more robotic voice on exactly the lines staff hear most, and "no quality
 * regression" is a first-class requirement (2026-07-18 spec).
 *
 * Only lines carrying real content (item names, totals, delays) cost a live TTS
 * call. The kitchen loop asks the same handful of questions all service, so this
 * split is the difference between affordable and not.
 */
export const LINES = {
  ask_item_ready:       { device: true, text: () => 'Ready hai kya?' },
  ask_ack_start:        { device: true, text: () => 'Shuru karo.' },
  ack_ok:               { device: true, text: () => 'Theek hai.' },
  ack_not_understood:   { device: true, text: () => 'Samajh nahi aaya.' },
  escalate_no_answer:   { device: true, text: () => 'Jawab nahi mila.' },
  escalate_session_lost:{ device: true, text: () => 'Connection chala gaya.' },

  new_ticket:   { device: false, text: (p) => `${p.itemName} banao, table ${p.tableNumber}.` },
  delay_notice: { device: false, text: (p) => `${p.itemName} ${p.minutes} minute late hai.` },
  order_ready:  { device: false, text: (p) => `Table ${p.tableNumber} ka ${p.itemName} ready hai.` },
  eta_answer:   { device: false, text: (p) => `${p.itemName} ${p.minutes} minute mein.` },
};

export function renderLine(lineId, params = {}) {
  const def = LINES[lineId];
  if (!def) throw new Error(`unknown line: ${lineId}`);
  if (def.device) return { mode: 'device', lineId, params };
  return { mode: 'tts', text: def.text(params) };
}
