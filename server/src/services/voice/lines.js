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
  // Names the dishes when it can ("Table 4, Americano aur 2 Cappuccino ready hai?")
  // — a kitchen with six tickets cannot answer a bare "ready hai kya?". The bundled
  // clip stays as the fallback: no names known, or live TTS unavailable.
  ask_item_ready: {
    device: (p) => !(p?.items?.length),
    text: (p) => (p?.items?.length ? `${p.label || 'Order'}, ${spokenItems(p.items)} ready hai?` : 'Ready hai kya?'),
  },
  ask_ack_start:        { device: true, text: () => 'Shuru karo.' },
  ack_ok:               { device: true, text: () => 'Theek hai.' },
  ack_not_understood:   { device: true, text: () => 'Samajh nahi aaya.' },
  // Shared phone, voice not recognised: nothing is written until a known voice answers.
  ask_who:              { device: true, text: () => 'Kaun bol raha hai?' },
  escalate_no_answer:   { device: true, text: () => 'Jawab nahi mila.' },
  escalate_session_lost:{ device: true, text: () => 'Connection chala gaya.' },

  new_ticket:   { device: false, text: (p) => `${p.itemName} banao, table ${p.tableNumber}.` },
  delay_notice: { device: false, text: (p) => `${p.itemName} ${p.minutes} minute late hai.` },
  order_ready:  { device: false, text: (p) => (p?.items?.length
    ? `${p.label || 'Order'} ka ${spokenItems(p.items)} ready hai.`
    : `Table ${p.tableNumber} ka ${p.itemName} ready hai.`) },
  eta_answer:   { device: false, text: (p) => `${p.itemName} ${p.minutes} minute mein.` },

  // Track F (C9): an ask outside the speaker's scope. Live TTS, never bundled —
  // the redirect names whoever the app WOULD show it to. Never speaks the answer.
  floor_scope_refusal: { device: false, text: (p) => {
    if (p?.reason === 'plan') return 'Yeh abhi aapke plan mein nahi hai.';
    if (p?.redirectTo) return `Yeh main nahi bata sakta, ${p.redirectTo} se pooch lijiye.`;
    return 'Yeh main nahi bata sakta.';
  } },

  // Track F (F3, #172): the server-side order draft, spoken back one turn at a
  // time to a captain whose phone is in their pocket. None of these is bundled —
  // the phone has no clip for a line that did not exist yesterday — so each names
  // a clip it DOES have to fall back on when live TTS fails: `ack_ok` when the
  // turn worked, `ack_not_understood` when it did not.
  draft_table_opened:   { device: false, fallback: 'ack_ok', text: (p) => `Table ${p.tableNumber} chalu, boliye.` },
  draft_line_added:     { device: false, fallback: 'ack_ok', text: (p) => `${spokenItems(p.items)} ${ACK_TAILS[(p.tail || 0) % ACK_TAILS.length]}` },
  draft_line_removed:   { device: false, fallback: 'ack_ok', text: (p) => `${p.name} hata diya.` },
  draft_qty_set:        { device: false, fallback: 'ack_ok', text: (p) => `${p.name} ab ${p.qty}.` },
  draft_note_added:     { device: false, fallback: 'ack_ok', text: (p) => `${p.name} mein ${p.note}, likh liya.` },
  draft_readback:       { device: false, fallback: 'ack_ok', text: (p) => (p?.items?.length
    ? `Table ${p.tableNumber} — ${spokenItems(p.items)}.`
    : `Table ${p.tableNumber} abhi khaali hai.`) },
  draft_punched:        { device: false, fallback: 'ack_ok', text: (p) => `Table ${p.tableNumber} ka order punch ho gaya.` },
  draft_already_punched:{ device: false, fallback: 'ack_ok', text: () => 'Order pehle hi punch ho gaya.' },
  draft_cancelled:      { device: false, fallback: 'ack_ok', text: () => 'Order cancel kar diya.' },
  draft_punch_failed:   { device: false, fallback: 'ack_not_understood', text: () => 'Punch nahi hua, screen pe dekhiye.' },
  draft_no_table:       { device: false, fallback: 'ack_not_understood', text: () => 'Pehle table number boliye.' },
  draft_empty:          { device: false, fallback: 'ack_not_understood', text: () => 'Order mein abhi kuch nahi hai.' },
  draft_pending_other_table: { device: false, fallback: 'ack_not_understood', text: (p) => `Table ${p.tableNumber} ka order abhi punch nahi hua.` },
  draft_unknown_table:  { device: false, fallback: 'ack_not_understood', text: (p) => `Table ${p.tableNumber} nahi mila.` },
  draft_which_item:     { device: false, fallback: 'ack_not_understood', text: (p) => `Kaunsa — ${p.candidates.join(' ya ')}?` },
  draft_which_variant:  { device: false, fallback: 'ack_not_understood', text: (p) => `${p.name} — ${p.labels.join(' ya ')}?` },
  draft_not_in_order:   { device: false, fallback: 'ack_not_understood', text: (p) => `${p.name} order mein nahi hai.` },
  draft_unavailable:    { device: false, fallback: 'ack_not_understood', text: (p) => `${p.name} abhi khatam hai.` },
  draft_not_supported:  { device: false, fallback: 'ack_not_understood', text: () => 'Yeh abhi screen se kijiye.' },
};

/**
 * Tails for the per-line ack. The captain hears one after every dish, all
 * service, so the same sentence each time is exactly what makes it sound like
 * a machine. Product's wording first.
 */
export const ACK_TAILS = Object.freeze([
  'punch kar diya hai, aage bolo.',
  'likh liya, aur bolo.',
  'ho gaya, aage?',
]);

export function renderLine(lineId, params = {}) {
  const def = LINES[lineId];
  if (!def) throw new Error(`unknown line: ${lineId}`);
  if (isDeviceLine(def, params)) return { mode: 'device', lineId, params };
  return { mode: 'tts', text: def.text(params) };
}

function isDeviceLine(def, params) {
  return typeof def.device === 'function' ? def.device(params) : def.device;
}

/** True when a line has a bundled clip to fall back on if live TTS fails. */
export function hasDeviceFallback(lineId) {
  const def = LINES[lineId];
  return !!def && isDeviceLine(def, {});
}

/**
 * "Americano", "Americano aur 2 Cappuccino", "Naan, Dal aur 2 Paneer Tikka".
 * Past four dishes the rest are counted, not read — a ticket is a glance, not a list.
 */
export function spokenItems(items) {
  const parts = items.map((i) => (i.qty > 1 ? `${i.qty} ${i.name}` : i.name));
  const shown = parts.length > 4 ? [...parts.slice(0, 3), `${parts.length - 3} aur items`] : parts;
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(', ')} aur ${shown[shown.length - 1]}`;
}
