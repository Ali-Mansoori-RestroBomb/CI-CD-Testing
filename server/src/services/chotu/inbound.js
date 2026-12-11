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
 * Owner beats manager on the same phone, matching deliver.js line 194, which
 * drops any manager whose phone is an owner's anywhere in the sweep. Two people
 * never share a number, so this only ever affects ONE human: somebody who owns
 * one store and manages another. deliver.js already never sends them that
 * second store's manager notes, so there is nothing here for inbound to miss —
 * but the two sides have to agree. Change one and you must change the other,
 * or a stop will stop a store that is still sending.
 *
 * (That a working owner-and-manager hears nothing as the manager is a real gap,
 * and it is deliver.js's — B4.3, #209 — not this file's.)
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
import { routeForDarkWeek } from './darkWeek.js';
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
 * The sender's number, exactly as the JID carried it.
 *
 * Deliberately NOT `normalizePhone`. That one is written for numbers an Indian
 * owner TYPED, so it prepends `91` to anything ten digits long — and a jid is
 * always already international. Run it on inbound digits and a Singapore
 * number (+65 9123 4567: ten digits in all) becomes `916591234567`, which is
 * also what the Indian mobile 65912-34567 normalises to. Two different people,
 * one key, and the stranger gets to score that owner's day and send `stop` on
 * their behalf. The same holds for Denmark (+45) and Norway (+47).
 *
 * So: the inbound side is taken literally, the STORED side is normalised (an
 * owner may well have typed a bare ten-digit number), and the two are compared.
 */
const inboundMsisdn = (phone) => String(phone ?? '').replace(/\D/g, '');

/**
 * Every outlet this phone speaks for, as the person Chotu would message.
 *
 * Only outlets with Chotu on are loaded at all, which is a handful of documents
 * platform-wide — cheap enough to compare phones in JS, and phones are stored
 * however they were typed ('+91 98765 43210'), so an equality query would miss.
 *
 * @param {string} phone the sender's number as the jid carried it (international digits)
 * @returns {Promise<Array<{ restaurant, staffId, role: 'owner'|'manager' }>>}
 */
export async function resolveSender(phone, now = new Date()) {
  // `phone` comes off a jid: full international digits, never a local form.
  const want = inboundMsisdn(phone);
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
  // B11 (#229): diverted with the notes, so a reply during the dark week does
  // not WhatsApp a real person either.
  const res = await send(routeForDarkWeek({
    instanceKey: PLATFORM_INSTANCE_KEY,
    restaurantId: targets[0].restaurant._id,
    to: phone,
    kind: 'text',
    payload: { text: reply },
    requireOptIn: false,
    allowQuietHours: true,
  }, {
    role: targets[0].role,
    restaurantName: targets[0].restaurant?.name,
  }, { log: () => {} }));
  return done({
    outcome, intent, value, restaurantIds,
    reply: res?.status === 'sent' ? reply : null,
    sendStatus: res?.status ?? 'failed',
  });
}
