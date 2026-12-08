/**
 * B4.2 (#208) — deterministic message templates: the always-available
 * fallback when the model cannot be trusted. Pure, no emoji, and no number
 * that is not already in an item body or the fixed wording.
 *
 * Shape follows escalation.js: a WORDING table per language.
 */
import { NOTE_LANGS } from '../../../models/ChotuNote.js';

export const NIGHT_QUESTION = Object.freeze({
  owner: Object.freeze({
    hinglish: 'Aaj ka din kaisa raha? 1 se 5 bhejo.',
    en: 'How was today? Reply 1 to 5.',
    hi: 'आज का दिन कैसा रहा? 1 से 5 भेजो।',
  }),
  manager: Object.freeze({
    hinglish: 'Aaj ka shift kaisa raha? 1 se 5 bhejo.',
    en: 'How was the shift today? Reply 1 to 5.',
    hi: 'आज की शिफ्ट कैसी रही? 1 से 5 भेजो।',
  }),
});

/**
 * B5.2 (#211) — the four things Chotu says back to an inbound reply, and the
 * only things he says back. One line each: an inbound answer is a moment the
 * person is holding the phone, and a paragraph there reads as a bot.
 */
export const INBOUND_REPLY = Object.freeze({
  score: Object.freeze({
    hinglish: 'Likh liya. Shukriya.',
    en: 'Noted. Thank you.',
    hi: 'लिख लिया। धन्यवाद।',
  }),
  stop: Object.freeze({
    hinglish: 'Theek hai, ab WhatsApp par nahi bhejunga. Notebook app mein khuli rahegi.',
    en: "Done, no more WhatsApp messages. The notebook stays open in the app.",
    hi: 'ठीक है, अब WhatsApp पर नहीं भेजूँगा। नोटबुक ऐप में खुली रहेगी।',
  }),
  less: Object.freeze({
    hinglish: 'Theek hai, ab kam bhejunga — sirf zaroori baatein.',
    en: 'Done, fewer messages from now on — only what matters.',
    hi: 'ठीक है, अब कम भेजूँगा — सिर्फ़ ज़रूरी बातें।',
  }),
  help: Object.freeze({
    hinglish: 'Din ka jawab 1 se 5 bhejo. Kam messages ke liye "kam", band karne ke liye "stop".',
    en: 'Reply 1 to 5 to rate the day. Send "less" for fewer messages, "stop" to stop them.',
    hi: 'दिन का जवाब 1 से 5 भेजो। कम messages के लिए "कम", बंद करने के लिए "stop"।',
  }),
});

const WORDING = Object.freeze({
  hinglish: {
    greeting: (name) => (name ? `Good morning ${name}.` : 'Good morning.'),
    ownerFallbackName: 'boss',
    morningHeader: 'Aaj dhyaan do:',
    mondayOpen: 'Is hafte ek kaam:',
    gentle: 'Kal subah baat karte hain.',
    alertFallback: 'Ek alert hai.',
  },
  en: {
    greeting: (name) => (name ? `Good morning ${name}.` : 'Good morning.'),
    ownerFallbackName: 'boss',
    morningHeader: 'Today, watch:',
    mondayOpen: 'One thing this week:',
    gentle: "Let's talk tomorrow morning.",
    alertFallback: 'There is an alert.',
  },
  hi: {
    greeting: (name) => (name ? `सुप्रभात ${name}।` : 'सुप्रभात।'),
    ownerFallbackName: 'बॉस',
    morningHeader: 'आज ध्यान दो:',
    mondayOpen: 'इस हफ्ते एक काम:',
    gentle: 'कल सुबह बात करते हैं।',
    alertFallback: 'एक अलर्ट है।',
  },
});

export function pickLang(lang) {
  return NOTE_LANGS.includes(lang) ? lang : 'hinglish';
}

const bodyOf = (i) => (typeof i?.body === 'string' ? i.body.trim() : '');
const bodies = (items) => (items || []).map(bodyOf).filter(Boolean);
/** The first item deep link, or null. The composer appends the same one after model text. */
export const firstLink = (items) => (items || []).find((i) => typeof i?.deepLink === 'string' && i.deepLink)?.deepLink || null;
const join = (parts) => parts.filter(Boolean).join('\n');

/** The night message's body: the items' bodies, one per line, then the deep link. '' when there are none. */
export function nightBody({ items } = {}) {
  return join([...bodies(items), firstLink(items)]);
}

/** The template's one gentle night line (digit-free). */
export function nightGentleLine({ lang } = {}) {
  return WORDING[pickLang(lang)].gentle;
}

function morning(w, audience, name, items) {
  const who = audience === 'owner' ? name || w.ownerFallbackName : name || null;
  const b = bodies(items);
  const list = b.length > 1 ? [w.morningHeader, ...b.map((x, n) => `${n + 1}. ${x}`)] : b;
  return join([w.greeting(who), ...list, firstLink(items)]);
}

function night(lang, audience, items) {
  return join([nightBody({ items }), nightGentleLine({ lang }), NIGHT_QUESTION[audience === 'manager' ? 'manager' : 'owner'][lang]]);
}

function monday(w, items) {
  const [first, ...rest] = bodies(items);
  return join([first ? `${w.mondayOpen} ${first}` : w.mondayOpen, ...rest, firstLink(items)]);
}

function alert(w, items) {
  const b = bodies(items);
  return join([...(b.length ? b : [w.alertFallback]), firstLink(items)]);
}

/** @returns {string} the whole message, never empty */
export function renderTemplate({ kind, lang, audience, name, items } = {}) {
  const l = pickLang(lang);
  const w = WORDING[l];
  switch (kind) {
    case 'morning': return morning(w, audience, name, items);
    case 'night': return night(l, audience, items);
    case 'monday': return monday(w, items);
    default: return alert(w, items);
  }
}
