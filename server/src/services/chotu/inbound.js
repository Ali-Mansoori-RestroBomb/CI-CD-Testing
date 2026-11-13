/**
 * B5.1 + B5.2 (#210, #211) — what happens when somebody WhatsApps Chotu back.
 *
 * The platform number was send-only. This is the whole of inbound, and by
 * decision it is tiny: a reply may set the day's 1-5 score, or turn Chotu's
 * WhatsApp down or off. Nothing else. v1 is read-only, so no message from a
 * phone can change an order, a price or a stock level — there is no path here
 * that reaches anything but `ChotuDay.replies` and `ChotuPrefs`.
 *
 * Three guards stand between a stranger and a write:
 *   - the number must belong to an owner or a manager of an outlet that has
 *     Chotu on (`chotuTier !== 'off'`). An unknown number gets NO reply at all:
 *     messaging a number we cannot name is the exact unsolicited-send pattern
 *     WhatsApp bans for, and silence is also the honest answer.
 *   - the message id is remembered, so a redelivery cannot score twice.
 *   - the parser (replyParser.js) answers "help" to anything it is not sure of.
 *
 * Owner beats manager on the same phone, matching deliver.js: a person who is
 * both is heard once, as the owner.
 */
import Restaurant from '../../models/Restaurant.js';
import Staff from '../../models/Staff.js';
import ChotuDay from '../../models/ChotuDay.js';
import ChotuPrefs from '../../models/ChotuPrefs.js';
import { whatsappGateway } from '../whatsapp/gateway.js';
import { PLATFORM_INSTANCE_KEY } from '../whatsapp/instanceKey.js';
import { normalizePhone } from '../whatsapp/phone.js';
import { businessDayKey } from '../../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../../utils/operatingHours.js';
import { chotuTier } from './tier.js';
import { parseReply } from './replyParser.js';
import { INBOUND_REPLY, pickLang } from './composer/templates.js';

const TAG = '[chotu-inbound]';

/**
 * Message ids already handled, so a reconnect's redelivery is a no-op.
 *
 * In memory on purpose: only the one process holding the instance lease ever
 * receives inbound (sessionManager's single-instance guard), so a shared store
 * would buy nothing. The residual is a restart inside the redelivery window —
 * the writes are idempotent (`setReply` replaces, a pref is set to the same
 * value), so the worst case is one duplicate acknowledgement.
 */
const SEEN_MAX = 500;
const seen = new Set();
function firstTime(id) {
  if (!id) return true; // no id to remember: let it through rather than drop a real reply
  if (seen.has(id)) return false;
  seen.add(id);
  if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
  return true;
}
/** Test seam. */
export function __resetSeen() { seen.clear(); }

const tzOf = (r) => r?.settings?.timezone || 'Asia/Kolkata';

/**
 * Every outlet this phone speaks for, as the person Chotu would message.
 *
 * Only outlets with Chotu on are loaded at all, which is a handful of documents
 * platform-wide — cheap enough to compare phones in JS, and phones are stored
 * however they were typed ('+91 98765 43210'), so an equality query would miss.
 *
 * @returns {Promise<Array<{ restaurant, staffId, role: 'owner'|'manager' }>>}
 */
export async function resolveSender(phone, now = new Date()) {
  const want = normalizePhone(phone);
  if (!want) return [];
  const outlets = (await Restaurant.find({ 'flags.chotuNotes': true }).lean())
    .filter((r) => chotuTier(r, now) !== 'off');
  if (!outlets.length) return [];

  const owned = outlets.filter((r) => normalizePhone(r.owner?.phone) === want);
  if (owned.length) return owned.map((r) => ({ restaurant: r, staffId: r._id, role: 'owner' }));

  const byId = new Map(outlets.map((r) => [String(r._id), r]));
  const staff = await Staff.find({
    restaurantId: { $in: [...byId.keys()] }, role: 'manager', isActive: { $ne: false },
  }).lean();
  return staff
    .filter((s) => normalizePhone(s.phone) === want)
    .map((s) => ({ restaurant: byId.get(String(s.restaurantId)), staffId: s._id, role: 'manager' }));
}

const DEFAULT_DEPS = Object.freeze({
  send: (args) => whatsappGateway.whatsappSend(args),
  log: console.log,
});

/**
 * @param {{ id?: string|null, phone: string, text: string, now?: Date }} message
 * @returns {Promise<{ outcome: string, intent: string|null, value: number|null,
 *   restaurantIds: string[], reply: string|null }>}
 */
export async function handleInbound({ id = null, phone, text, now = new Date() }, deps = {}) {
  const { send, log } = { ...DEFAULT_DEPS, ...deps };
  const done = (o) => {
    log(TAG, JSON.stringify({
      outcome: o.outcome, intent: o.intent, value: o.value, restaurantIds: o.restaurantIds, replied: !!o.reply,
    }));
    return o;
  };
  const nothing = (outcome, intent = null) => done({ outcome, intent, value: null, restaurantIds: [], reply: null });

  if (!firstTime(id)) return nothing('duplicate');

  const targets = await resolveSender(phone, now);
  // A number we cannot name gets no reply: we do not message strangers, and we
  // have nothing true to tell them anyway.
  if (!targets.length) return nothing('unknown_sender');

  const { intent, value } = parseReply(text);
  const restaurantIds = targets.map((t) => String(t.restaurant._id));

  // One prefs row per outlet-and-person; the first one's language is the one
  // Chotu answers in (a person on two outlets reads one language, not two).
  const prefs = [];
  for (const t of targets) prefs.push(await ChotuPrefs.forUser(t.restaurant._id, t.staffId));
  const lang = pickLang(prefs[0]?.lang);
  const hadStopped = prefs.some((p) => p?.whatsapp === false);

  let outcome = 'helped';
  if (intent === 'score') {
    // The outlet's own business day, not the server's: a reply at 00:30 answers
    // for the day that has not closed yet wherever `businessDayStart` says so.
    for (const t of targets) {
      const day = businessDayKey(now, tzOf(t.restaurant), businessDayOffsetMinutes(t.restaurant));
      await ChotuDay.setReply(t.restaurant._id, day, { staffId: t.staffId, value, raw: String(text).slice(0, 200) });
    }
    outcome = 'scored';
  } else if (intent === 'stop' || intent === 'less') {
    const patch = intent === 'stop' ? { whatsapp: false } : { volume: 'less' };
    for (const t of targets) {
      await ChotuPrefs.updateOne({ restaurantId: t.restaurant._id, staffId: t.staffId }, { $set: patch });
    }
    outcome = intent === 'stop' ? 'stopped' : 'quieter';
  }

  // Somebody who has already said stop hears back only when they say it again.
  // Everything else they send is recorded in silence — that is what stop meant.
  if (hadStopped && intent !== 'stop') return done({ outcome, intent, value, restaurantIds, reply: null });

  const reply = INBOUND_REPLY[intent][lang];
  // A reply to a message the person sent a moment ago: no opt-in to check, and
  // quiet hours do not apply — they are the one awake and typing.
  const res = await send({
    instanceKey: PLATFORM_INSTANCE_KEY,
    restaurantId: targets[0].restaurant._id,
    to: phone,
    kind: 'text',
    payload: { text: reply },
    requireOptIn: false,
    allowQuietHours: true,
  });
  return done({
    outcome, intent, value, restaurantIds,
    reply: res?.status === 'sent' ? reply : null,
    sendStatus: res?.status ?? 'failed',
  });
}
