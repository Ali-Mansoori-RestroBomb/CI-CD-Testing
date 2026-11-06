/**
 * Tails for the per-line ack. The captain hears one after every dish, all
 * service, so the same sentence each time is exactly what makes it sound like
 * a machine. Product's wording first.
 */
const ACK_TAIL_TEXT = [
  'punch kar diya hai, aage bolo.',
  'likh liya, aur bolo.',
  'ho gaya, aage?',
];
export const ACK_TAILS = Object.freeze([...ACK_TAIL_TEXT]);
const tailIndex = (tail) => (Number(tail) || 0) % ACK_TAIL_TEXT.length;

/**
 * Counts with a bundled clip. "char naan" is the commonest add there is, so a
 * count must not be what sends the dish name back to live TTS. Past ten the
 * number is spoken inside the name clip instead — rare, and only slower.
 */
const COUNT_WORDS = {
  2: 'do', 3: 'teen', 4: 'chaar', 5: 'paanch', 6: 'chhe', 7: 'saat', 8: 'aath', 9: 'nau', 10: 'das',
};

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

  new_ticket: {
  device: false,
  text: (p) => {
    const label = p.label || (p.tableNumber != null
      ? `Table ${p.tableNumber}`
      : 'Order');
    const dishes = p.items?.length
      ? spokenItems(p.items)
      : (p.itemName || 'order');

    return `${label}, ${dishes} banao.`;
  },
},
  delay_notice: { device: false, text: (p) => `${p.itemName} ${p.minutes} minute late hai.` },
  order_ready:  { device: false, text: (p) => (p?.items?.length
    ? `${p.label || 'Order'} ka ${spokenItems(p.items)} ready hai.`
    : `Table ${p.tableNumber} ka ${p.itemName} ready hai.`) },
  // K2 (#175): the chef's current dish closed and this one is next. Live TTS —
  // it carries the dish names — and routine, so it waits while the chef talks.
  queue_start_next: { device: false, text: (p) => (p?.items?.length
    ? `Ab ${p.label || 'Order'}, ${spokenItems(p.items)} shuru karo.`
    : `Ab ${p?.label || 'agla order'} shuru karo.`) },
  eta_answer:   { device: false, text: (p) => `${p.itemName} ${p.minutes} minute mein.` },

  // Track F (C9): an ask outside the speaker's scope. Live TTS, never bundled —
  // the redirect names whoever the app WOULD show it to. Never speaks the answer.
  floor_scope_refusal: { device: false, text: (p) => {
    if (p?.reason === 'plan') return 'Yeh abhi aapke plan mein nahi hai.';
    if (p?.redirectTo) return `Yeh main nahi bata sakta, ${p.redirectTo} se pooch lijiye.`;
    return 'Yeh main nahi bata sakta.';
  } },

  // A draft followed its person to this device: say which table the words land on.
  draft_table_moved: { device: false, fallback: 'ack_ok', text: (p) => `Table ${p.tableNumber} ka order.` },
  // A permitted question answered from the app's own numbers. Live TTS, with the
  // bundled ack as the fallback; the text still goes back with it for the screen.
  chotu_answer: { device: false, fallback: 'ack_not_understood', text: (p) => p.text },

  // F6 (#176): what to suggest for what the GUEST asked the captain. Live TTS —
  // dish names — with the bundled ack as the fallback when TTS is down.
  floor_guest_suggest: { device: false, fallback: 'ack_ok', text: (p) =>
    `${p.topic} mein ${spokenItems((p.names || []).map((name) => ({ name, qty: 1 })))} — suggest karo.` },

  // Track F (F3, #172): the server-side order draft, spoken back one turn at a
  // time to a captain whose phone is in their pocket. None of these is bundled —
  // the phone has no clip for a line that did not exist yesterday — so each names
  // a clip it DOES have to fall back on when live TTS fails: `ack_ok` when the
  // turn worked, `ack_not_understood` when it did not.
  draft_table_opened:   { device: false, fallback: 'ack_ok', text: (p) => `Table ${p.tableNumber} chalu, boliye.` },
  // F5 (#173): spoken as clips, not one sentence — see `parts`. `text` is still
  // the whole sentence: it is what the screen shows, and the fallback's caption.
  draft_line_added:     { device: false, fallback: 'ack_ok', text: (p) => `${spokenItems(p.items)} ${ACK_TAILS[tailIndex(p.tail)]}`,
    parts: (p) => ackParts(p.items, p.tail) },
  // One dish name, the only live-TTS clip in an ack. Its text is exactly what the
  // menu pre-render warms, so the first "paneer tikka" of the night is a cache hit.
  draft_item_name:      { device: false, fallback: 'ack_ok', text: (p) => String(p.name) },
  draft_line_removed:   { device: false, fallback: 'ack_ok', text: (p) => `${p.name} hata diya.` },
  draft_qty_set:        { device: false, fallback: 'ack_ok', text: (p) => `${p.name} ab ${p.qty}.` },
  draft_note_added:     { device: false, fallback: 'ack_ok', text: (p) => `${p.name} mein ${p.note}, likh liya.` },
  draft_readback:       { device: false, fallback: 'ack_ok', text: (p) => (p?.items?.length
    ? `Table ${p.tableNumber} — ${spokenItems(p.items)}.`
    : `Table ${p.tableNumber} abhi khaali hai.`) },
  draft_punched:        { device: false, fallback: 'ack_ok', text: (p) => `Table ${p.tableNumber} ka order punch ho gaya.` },
  draft_already_punched:{ device: false, fallback: 'ack_ok', text: () => 'Order pehle hi punch ho gaya.' },
  draft_cancelled:      { device: false, fallback: 'ack_ok', text: () => 'Order cancel kar diya.' },
  draft_cancel_ask:     { device: false, fallback: 'ack_not_understood', text: (p) => `Table ${p.tableNumber} ka poora order cancel karun? Haan ya na boliye.` },
  draft_cancel_kept:    { device: false, fallback: 'ack_ok', text: (p) => `Theek hai, table ${p.tableNumber} ka order chalu hai.` },
  draft_cancel_other_table: { device: false, fallback: 'ack_not_understood', text: (p) => `Abhi table ${p.heldTable} ka order le raha hoon, table ${p.tableNumber} ka nahi. Kuch cancel nahi kiya.` },
  draft_cancel_no_order: { device: false, fallback: 'ack_not_understood', text: (p) => `Table ${p.tableNumber} ka koi order abhi le nahi raha. Punch hua order screen se cancel kijiye.` },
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

  // F5 (#173): the bundled halves of the two-clip ack. Fixed phrases, so they are
  // rendered once with Bulbul and shipped in the app like every other device line:
  // rotating the tail costs nothing, and a count never needs a TTS call.
  ...Object.fromEntries(ACK_TAIL_TEXT.map((t, i) => [`floor_ack_tail_${i + 1}`, { device: true, text: () => t }])),
  ...Object.fromEntries(Object.entries(COUNT_WORDS).map(([n, w]) => [`floor_count_${n}`, { device: true, text: () => w }])),
  floor_join_aur:       { device: true, text: () => 'aur' },
};

/** "Paneer Tikka", "Dal Makhani Half" — one dish as the ack says it, and as the pre-render warms it. */
export function spokenDishName(name, variantLabel) {
  return variantLabel ? `${name} ${variantLabel}` : String(name);
}

/**
 * The per-dish ack as an ordered list of clips: [count] name ... [aur] [count]
 * name, then a bundled tail. Only the names are live TTS, and those are cached
 * and pre-rendered per menu. Past four dishes the sentence is read whole
 * instead (spokenItems counts the rest) — a long list is rare, and gluing many
 * clips together is where the seams start to show.
 */
function ackParts(items = [], tail) {
  if (!items.length || items.length > 4) return null;
  const parts = [];
  items.forEach((it, i) => {
    if (i > 0 && i === items.length - 1) parts.push({ lineId: 'floor_join_aur' });
    const qty = Number(it.qty) || 1;
    if (qty > 1 && COUNT_WORDS[qty]) parts.push({ lineId: `floor_count_${qty}` });
    const name = qty > 1 && !COUNT_WORDS[qty] ? `${qty} ${it.name}` : it.name;
    parts.push({ lineId: 'draft_item_name', params: { name } });
  });
  parts.push({ lineId: `floor_ack_tail_${tailIndex(tail) + 1}` });
  return parts;
}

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
export function hasDeviceFallback(lineId, params = {}) {
  const def = LINES[lineId];
  return !!def && isDeviceLine(def, params);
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
