/**
 * B11 (#229) — the dark week's safety valve.
 *
 * The week is run against a real store with real data, and the one failure it
 * has no recovery from is a message reaching a real person. So while
 * `CHOTU_DARK_WEEK_TO` is set, EVERY Chotu message goes to that one number
 * instead, with a line on top naming who it was really for.
 *
 * Two things this deliberately does NOT do:
 *
 *  - It does not touch the gateway. The same gateway carries e-bills to
 *    customers, and a redirect that caught those would send a stranger's bill
 *    to the product owner's phone. Only Chotu's own send path asks this.
 *  - It does not silence anything. A held message teaches nothing; the point
 *    of the week is to read what would have gone out, in the order it would
 *    have gone, at the hour it would have gone.
 *
 * It is loud on purpose. Every redirect logs, and `assertDarkWeekSane` refuses
 * a start where the variable is set to something that is not a phone number —
 * a typo there means the week runs with the valve open.
 */
import { normalizePhone } from '../whatsapp/phone.js';

const TAG = '[chotu-dark-week]';
export const DARK_WEEK_ENV = 'CHOTU_DARK_WEEK_TO';

/** The number every Chotu message is diverted to, or null when the week is off. */
export function darkWeekNumber(env = process.env) {
  const raw = env?.[DARK_WEEK_ENV];
  if (!raw) return null;
  const digits = normalizePhone(raw);
  // 10 local digits become 12 with the country code; anything shorter is a typo.
  return digits.length >= 10 ? digits : null;
}

/** True while the week is running. */
export const inDarkWeek = (env = process.env) => darkWeekNumber(env) !== null;

/**
 * Refuse to start with the variable set to something unusable.
 *
 * A typo'd number does not fail loudly on its own — `darkWeekNumber` returns
 * null and every message goes to its real recipient, which is the exact
 * outcome the week exists to prevent.
 */
export function assertDarkWeekSane(env = process.env) {
  const raw = env?.[DARK_WEEK_ENV];
  if (!raw) return null;
  const to = darkWeekNumber(env);
  if (!to) {
    throw new Error(
      `${DARK_WEEK_ENV} is set to ${JSON.stringify(raw)}, which is not a phone number. ` +
      'Chotu would message real people. Fix it or unset it.',
    );
  }
  return to;
}

/**
 * Rewrite one send for the dark week, or hand it back untouched.
 *
 * @param {{ to: string, payload: { text: string }, [k: string]: any }} send
 * @param {{ role?: string, personKey?: string, restaurantName?: string }} about
 *   who it was really for; named in the message so routing can be checked by
 *   reading the phone, which is the only place the week is actually observed.
 */
export function routeForDarkWeek(send, about = {}, { env = process.env, log = console.log } = {}) {
  const to = darkWeekNumber(env);
  if (!to) return send;

  const who = [
    about.restaurantName || null,
    about.role || null,
    // The real number, so a mis-routed message is visible rather than merely absent.
    send.to ? `to ${normalizePhone(send.to)}` : null,
  ].filter(Boolean).join(' · ');

  log(TAG, JSON.stringify({ divertedFrom: normalizePhone(send.to), to, role: about.role ?? null }));

  return {
    ...send,
    to,
    // Opt-in and quiet hours belong to the real recipient, not to the test
    // phone: the week is about WHAT Chotu says and WHEN it decides to, and
    // both have already been decided by the time a send reaches here.
    payload: { ...send.payload, text: `[DARK WEEK — ${who}]\n${send.payload?.text ?? ''}` },
  };
}
