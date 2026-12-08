/**
 * B5.1 (#210) — reading inbound messages off a Baileys `messages.upsert`.
 *
 * Pure, and deliberately narrow. The platform number was send-only until now,
 * so everything that arrives on it is either a reply to one of Chotu's own
 * messages or noise, and the noise is the larger half: groups the number was
 * added to, status posts, our own sends echoed back, and the history replay
 * Baileys emits as `type: 'append'` after every reconnect.
 *
 * Dropping those here, before any caller sees them, is what keeps a reconnect
 * from re-scoring a week of days — see `chotu/inbound.js` for the second,
 * per-message guard.
 *
 * A message counts only when its whole body is text. An image with the caption
 * "4" is a photo of something, not an answer, and a caption that silently
 * scored the day would be impossible for the sender to understand.
 */

/** Wrappers a disappearing or view-once chat puts around the real message. */
const WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage'];

/** Unwrap, then take the text only if the message IS text. */
function textOf(message, depth = 0) {
  if (!message || typeof message !== 'object' || depth > 4) return null;
  for (const w of WRAPPERS) {
    if (message[w]?.message) return textOf(message[w].message, depth + 1);
  }
  if (typeof message.conversation === 'string') return message.conversation;
  if (typeof message.extendedTextMessage?.text === 'string') return message.extendedTextMessage.text;
  return null;
}

/**
 * The sender's phone number, digits only.
 *
 * A `@lid` jid is WhatsApp's privacy-preserving id, NOT a number; the real one
 * rides alongside as `senderPn` when the chat has one, and when it does not
 * there is nobody we could map to a staff member, so the message is dropped.
 */
function phoneOf(key) {
  const jid = typeof key?.senderPn === 'string' ? key.senderPn : key?.remoteJid;
  if (typeof jid !== 'string' || !jid.endsWith('@s.whatsapp.net')) return null;
  // `919812345678:12@s.whatsapp.net` — the `:12` is the sender's device, not the number.
  const digits = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  return digits || null;
}

/**
 * @param {{ type?: string, messages?: unknown[] }} upsert the Baileys event
 * @returns {Array<{ id: string|null, phone: string, text: string, pushName: string|null, at: Date }>}
 *   one entry per message worth reading, in arrival order
 */
export function readUpsert(upsert) {
  // 'append' is history sync — old messages replayed on reconnect, not new ones.
  if (upsert?.type !== 'notify' || !Array.isArray(upsert.messages)) return [];
  const out = [];
  for (const m of upsert.messages) {
    if (!m || typeof m !== 'object') continue;
    const { key } = m;
    if (key?.fromMe) continue;
    if (typeof key?.remoteJid !== 'string') continue;
    // Groups, broadcast lists and status: Chotu answers people, not rooms.
    if (key.remoteJid.endsWith('@g.us') || key.remoteJid.endsWith('@broadcast')) continue;
    const phone = phoneOf(key);
    if (!phone) continue;
    const text = textOf(m.message);
    if (typeof text !== 'string' || !text) continue;
    const seconds = Number(m.messageTimestamp);
    out.push({
      id: typeof key.id === 'string' ? key.id : null,
      phone,
      text,
      pushName: typeof m.pushName === 'string' ? m.pushName : null,
      at: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null,
    });
  }
  return out;
}
