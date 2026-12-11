/**
 * B4.3 (#209) — the trial gate: may this planned Chotu message go on WhatsApp?
 *
 * Pure: no database, no clock. Chotu messages carry revenue numbers meant for
 * the owner alone, so during the trial WhatsApp reaches ONLY the owner's own
 * mobile, and only their own summaries. A send to a manager, staff or any other
 * number is the failure this gate exists to prevent, so the default is the safe
 * one (trial) and everything unknown fails closed.
 *
 * Full mode needs EVERY outlet in the message flagged `chotuWhatsappFull ===
 * true`; one outlet in trial puts the whole message under trial rules.
 */
import { normalizePhone } from '../whatsapp/phone.js';

export const TRIAL_KINDS = ['morning', 'night', 'monday'];

const TRIAL = Object.freeze({ ok: false, reason: 'trial_owner_only' });
const OK = Object.freeze({ ok: true, reason: null });

export function mayWhatsApp({ outlets, audience, kind, to } = {}) {
  const list = Array.isArray(outlets) ? outlets : [];
  if (list.length > 0 && list.every((o) => o?.flags?.chotuWhatsappFull === true)) {
    return { ...OK };
  }
  if (audience !== 'owner' || !TRIAL_KINDS.includes(kind) || list.length === 0) return { ...TRIAL };
  const dest = normalizePhone(to);
  if (!dest) return { ...TRIAL };
  const allOwn = list.every((o) => {
    const own = normalizePhone(o?.owner?.phone);
    return own !== '' && own === dest;
  });
  return allOwn ? { ...OK } : { ...TRIAL };
}
