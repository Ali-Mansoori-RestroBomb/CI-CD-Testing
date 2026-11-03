/**
 * Which knowledge domain a spoken ask is about — the input scope.js judges.
 *
 * Pure and deterministic: Hinglish keyword rules, no LLM. It only has to be
 * good enough to put an ask in the right drawer (sales, money, menu…); it does
 * not answer anything. Returns null for anything that is not an ask, so order
 * speech ("do paneer tikka", "bill print karo") is never mistaken for one.
 *
 * Domains: menu · tables · orders · kitchen · stock · sales · staff · money · outside
 * (PRD §5.2). A topic narrows a domain where the app draws a finer line —
 * `wages` inside staff (payroll is owner-only), `walkaway` inside money.
 */

// "batao" is how a question is usually put on the floor ("is hafte ka report batao").
const QUESTION_CUE = /\b(kitna|kitni|kitne|kya|kaise|kaisa|kaisi|kaun|kaunsa|kab|kahan|kyun|kyu|how|what|which|why|when|batao|bataiye|bata|dikhao|sunao)\b/;

// Domains where a bare mention is already an ask: nobody orders a dish called
// "sale" or "salary", so these do not need a question word ("Is hafte ka sale?").
const SENSITIVE = [
  { domain: 'staff', topic: 'wages', rx: /\b(salary|salaries|salari|tankha|tankhwah|tankhwa|pagar|pagaar|wage|wages|payroll|vetan)\b/ },
  { domain: 'money', topic: 'walkaway', rx: /\b(loss|nuksan|nuksaan|ghata)\b/ },
  { domain: 'sales', rx: /\b(sale|sales|bika|biki|bikri|becha|bechi|revenue|kamai|kamaya|collection|galla|turnover)\b/ },
  // A day's total is the business, not this cart: "kal ka total", "aaj kitna hua".
  { domain: 'sales', rx: /\b(aaj|kal|hafte|hafta|mahine|mahina|week|month)\b.*\b(total|kitna (hua|bana|aaya))\b/ },
];

// Everyday domains: only an ask when phrased as a question.
const EVERYDAY = [
  // "Table 4 wale chale gaye" is a statement; only asked about does it become walk-away money.
  { domain: 'money', topic: 'walkaway', rx: /\b(chali gayi|chale gaye|chala gaya|walk ?away|walkout)\b/ },
  // Not in SENSITIVE: "business lunch" is a dish name, so these need the question word.
  { domain: 'sales', rx: /\b(business|dhandha|dhanda|profit|munafa|aamdani|earning|earnings)\b/ },
  { domain: 'money', rx: /\b(cash register|drawer)\b|\bkitna cash\b/ },
  // Takings by tender: "aaj cash kitna aaya", "UPI se kitna mila" (#267).
  { domain: 'money', rx: /\b(cash|upi|card|online)\b.*\b(aaya|aya|mila|aayi|collect|collection|payment)\b|\b(average|avg) bill\b/ },
  { domain: 'tables', topic: 'bill', rx: /\b(bill)\b/ },
  { domain: 'tables', topic: 'wait', rx: /\b(wait|intezaar|intezar|khali|jagah)\b|\b\d+ log\b|\bkitne log\b/ },
  { domain: 'stock', rx: /\b(stock|khatam|bacha|bachi|bache|inventory)\b/ },
  { domain: 'staff', rx: /\b(staff|attendance|haazri|hazri|chutti|shift)\b/ },
  // After stock and staff, whose own reports belong to them: "stock report batao".
  { domain: 'sales', rx: /\b(report|reports)\b/ },
  // Recipe questions are menu questions ("recipe kya hai", "kaise banate hai").
  { domain: 'menu', rx: /\b(recipe|recipes|ingredient|ingredients)\b|\bkaise ban(ta|te|ti|ate|ati|aate|aya|ega)?\b/ },
  { domain: 'menu', rx: /\b(menu|spicy|teekha|tikha|meetha|mitha|veg|dish|recommend|special|accha|achha|best|daam|price)\b/ },
  { domain: 'kitchen', rx: /\b(kitchen|chef|ready|ban raha|bana)\b/ },
  { domain: 'orders', rx: /\b(order|orders)\b/ },
  { domain: 'outside', rx: /\b(weather|mausam|baarish|barish|cricket|match|news|khabar)\b/ },
];

const ADVICE = /\b(badhau|badhaun|badhaye|badhayein|badhana|improve|tips|sujhao|salah|kya karu|kya karun|kya karein)\b|\bkaise badh/;

// Words that make a sentence a question whatever else is in it.
const STRONG_CUE = /\b(kitna|kitni|kitne|kya|kaise|kaisa|kaisi|kaun|kaunsa|kab|kahan|kyun|kyu|how|what|which|why|when)\b/;
const LEADING_QTY = /^(\d+|ek|do|teen|tin|char|chaar|paanch|panch|che|chhe|saat|aath|nau|das)\s/;
const ADD_VERB = /\b(add|daal|daalo|dalo|laga|lagao)\b/;

/**
 * An order, however it ends. Getting this wrong costs a dish, and adding one can tell
 * nobody anything, so an order wins any doubt: "do veg burger batao", "do business lunch".
 */
function isOrderSpeech(text) {
  return !STRONG_CUE.test(text) && (LEADING_QTY.test(text) || ADD_VERB.test(text));
}

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {string} transcript
 * @returns {null | { domain: string, topic?: string, kind: 'fact'|'advice' }}
 */
export function classifyAsk(transcript) {
  // People chat, then command ("kya special hai. do americano add karo"): the last
  // sentence is what they want now.
  const sentences = String(transcript || '').split(/[.!?]/).map(normalize).filter(Boolean);
  const text = sentences[sentences.length - 1];
  if (!text) return null;
  if (isOrderSpeech(text)) return null;
  const whole = sentences.join(' ');
  const kind = ADVICE.test(whole) ? 'advice' : 'fact';

  for (const rule of SENSITIVE) {
    if (rule.rx.test(whole)) return withTopic(rule, kind);
  }

  // A "?" is not enough on its own: speech-to-text punctuates orders too ("Do veg burger?").
  if (!QUESTION_CUE.test(whole) && kind !== 'advice') return null;
  for (const rule of EVERYDAY) {
    if (rule.rx.test(whole)) return withTopic(rule, kind);
  }
  return null;
}

function withTopic({ domain, topic }, kind) {
  return topic ? { domain, topic, kind } : { domain, kind };
}
