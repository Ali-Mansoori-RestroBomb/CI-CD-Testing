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
};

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
