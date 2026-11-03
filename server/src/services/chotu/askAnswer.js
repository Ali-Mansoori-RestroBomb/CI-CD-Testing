/**
 * Answers a question the scope gate has already allowed. Holds no permission logic:
 * by the time this runs, scope.js has said this person may hear it.
 *
 * Only answers from the same numbers the app shows, and returns null for anything it
 * cannot answer that way, so a caller can pass it on. Chotu saying nothing useful is
 * better than Chotu saying a wrong number (#265 bug 6: "aaj ka sale" answered ₹0
 * from an empty cart).
 *
 * Every dependency is injected; the composition root is askAnswer.instance.js.
 */
const WORD_NUMBERS = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10,
};

const rupees = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

function normalize(text) {
  return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

// The words of a plain "how much did the whole store sell" question. Anything else in
// the sentence narrows it to something this figure does not answer: a dish ("paneer
// tikka kitna bika"), a tender ("aaj cash kitna aaya"), another period ("pichhle hafte",
// "parso", "last month"), a comparison ("kal se zyada").
const WHOLE_STORE_WORDS = new Set([
  'aaj', 'kal', 'today', 'yesterday', 'is', 'this', 'hafte', 'hafta', 'week', 'mahine', 'mahina', 'month',
  'ka', 'ki', 'ke', 'mein', 'me', 'hamara', 'hamari', 'apna', 'apni', 'abhi', 'ab', 'tak',
  'kitna', 'kitni', 'kitne', 'kya', 'how', 'much', 'what', 'hua', 'hui', 'hue', 'hai', 'tha', 'thi', 'was', 'bana', 'aaya', 'gaya',
  'sale', 'sales', 'total', 'business', 'dhandha', 'dhanda', 'bikri', 'revenue', 'kamai', 'kamaya', 'collection',
  'galla', 'turnover', 'report', 'reports', 'bika', 'biki',
  'batao', 'bataiye', 'bata', 'do', 'dikhao', 'sunao', 'chotu', 'chhotu', 'sling', 'suno', 'bhai', 'boss', 'sir',
]);

/** Which period the question means. Null when it is not the whole store for one period. */
export function salesPeriod(transcript) {
  const words = normalize(transcript).split(' ').filter(Boolean);
  if (!words.every((w) => WHOLE_STORE_WORDS.has(w))) return null;
  const t = words.join(' ');
  if (/\b(kal|yesterday)\b/.test(t)) return { preset: 'yesterday', say: 'Kal' };
  if (/\b(hafte|hafta|week)\b/.test(t)) return { preset: 'this_week', say: 'Is hafte' };
  if (/\b(mahine|mahina|month)\b/.test(t)) return { preset: 'this_month', say: 'Is mahine' };
  return { preset: 'today', say: 'Aaj' };
}

/** "4 log" / "chaar log" -> 4. Null when no party size was said. */
export function partySizeIn(transcript) {
  const m = normalize(transcript).match(/\b(\d+|[a-z]+) (log|logo|logon|people|guests?)\b/);
  if (!m) return null;
  if (/^\d+$/.test(m[1])) return Number(m[1]);
  return WORD_NUMBERS[m[1]] ?? null;
}

// #267 (improve 3): the narrower business questions a manager actually asks on the floor.
// Each reads the same Today-report rollup as the whole-store figure, for one period.
// Anything that compares ("kal se zyada"), reaches back further ("pichhle hafte"), or is
// about the cash drawer rather than takings stays unanswered — a wrong number is worse.
const COMPARISON = /\bse (zyada|jyada|kam)\b|\b(compare|comparison|vs|versus|mukable|mukabla)\b/;
const OTHER_PERIOD = /\b(pichhle|pichle|pichla|last|parso|parson|agle|next|pehle|pahle|beete|guzre|ago)\b/;
const DRAWER = /\b(register|drawer|galla|gallah|tijori)\b/;
const TOP_ITEMS = /\b(sabse zyada|sabse jyada|sabse jada|top|best ?seller|most)\b/;
const PAYMENT = /\b(cash|upi|card|online)\b/;
const ORDER_COUNT = /\b(kitne|kitna|kitni|how many)\b.*\b(order|orders|bill|bills)\b|\b(order|orders|bill|bills)\b.*\b(kitne|kitna|kitni)\b/;
const AVERAGE = /\b(average|avg|aov|ausat)\b/;

/** The one period a question means; null when it reaches somewhere this does not answer. */
export function askPeriod(transcript) {
  const t = normalize(transcript);
  if (OTHER_PERIOD.test(t) || COMPARISON.test(t)) return null;
  if (/\b(kal|yesterday)\b/.test(t)) return { preset: 'yesterday', say: 'Kal' };
  if (/\b(hafte|hafta|week)\b/.test(t)) return { preset: 'this_week', say: 'Is hafte' };
  if (/\b(mahine|mahina|month)\b/.test(t)) return { preset: 'this_month', say: 'Is mahine' };
  return { preset: 'today', say: 'Aaj' };
}

const PAY_LABEL = { cash: 'cash', upi: 'UPI', card: 'card', online: 'online' };

const RECIPE = /\b(recipe|recipes|ingredient|ingredients)\b|\bkaise ban|\bkya kya daal/;

export function makeAskAnswerer({ salesFor, suggestFor, parseMenuAsk, waitFor }) {
  /** Top dishes, a tender's takings, the order count or the average bill — or null. */
  async function detail(restaurantId, transcript, { money }) {
    const t = normalize(transcript);
    if (DRAWER.test(t)) return null;
    const wantsTop = TOP_ITEMS.test(t);
    const tender = (t.match(PAYMENT) || [])[1];
    const wantsCount = ORDER_COUNT.test(t);
    const wantsAvg = AVERAGE.test(t);
    if (!wantsTop && !tender && !wantsCount && !wantsAvg) return null;
    const period = askPeriod(transcript);
    if (!period) return null;
    const s = await salesFor(restaurantId, period.preset);
    if (!s) return null;
    // What sells best is a sales report, so the orders domain does not reach it: asked as
    // "sabse zyada order kya hai", a captain would hear what the app shows only in Reports.
    if (wantsTop && !money) return null;
    if (wantsTop) {
      const top = (s.topItems || []).slice(0, 3);
      if (!top.length) return `${period.say} abhi tak kuch nahi bika.`;
      const [first, ...rest] = top;
      const tail = rest.length ? `, phir ${rest.map((i) => i.name).join(' aur ')}` : '';
      return `${period.say} sabse zyada ${first.name} bika, ${first.qty} plate${tail}.`;
    }
    // Takings by tender and the average bill are money; an order count is not.
    if (tender && money) {
      const row = s.byPayment?.[tender] || { orders: 0, revenue: 0 };
      if (!row.orders) return `${period.say} ${PAY_LABEL[tender]} mein koi payment nahi aaya.`;
      return `${period.say} ${PAY_LABEL[tender]} mein ${rupees(row.revenue)} aaya, ${row.orders} bill.`;
    }
    if (wantsAvg && money) {
      if (!s.orders) return `${period.say} abhi tak koi bill settle nahi hua.`;
      return `${period.say} average bill ${rupees(s.aov ?? s.revenue / s.orders)} hai, ${s.orders} order par.`;
    }
    if (wantsCount) {
      const soFar = period.preset === 'today' ? ' abhi tak' : '';
      const live = s.pipeline && period.preset === 'today'
        ? (s.pipeline.received || 0) + (s.pipeline.preparing || 0)
        : 0;
      const kitchen = live ? ` Abhi ${live} kitchen mein hain.` : '';
      return `${period.say}${soFar} ${s.orders || 0} order settle hue.${kitchen}`;
    }
    return null;
  }

  async function sales(restaurantId, transcript) {
    const narrow = await detail(restaurantId, transcript, { money: true });
    if (narrow) return narrow;
    const period = salesPeriod(transcript);
    if (!period) return null;
    const { revenue, orders } = await salesFor(restaurantId, period.preset);
    // "Settled", because that is what the dashboard's figure counts: a running table
    // adds nothing until it is paid, so "no sale" would be untrue during service.
    const soFar = period.preset === 'today' ? ' abhi tak' : '';
    if (!orders) return `${period.say}${soFar} koi bill settle nahi hua.`;
    return `${period.say}${soFar} ${rupees(revenue)} ka sale settle hua, ${orders} order.`;
  }

  async function menu(restaurantId, transcript) {
    // Recipes are not in the system yet (K7, #182: code only, content blocked), and
    // inventing a method for a dish is worse than saying so.
    if (RECIPE.test(normalize(transcript))) return 'Recipe abhi mere paas nahi hai, chef se pooch lijiye.';
    const kinds = parseMenuAsk(transcript);
    if (!kinds.length) return null;
    const found = await suggestFor(restaurantId, kinds);
    if (!found) return null;
    return `${found.topic} mein ${found.names.join(' aur ')} hai.`;
  }

  async function wait(restaurantId, transcript) {
    const party = partySizeIn(transcript);
    const out = await waitFor(restaurantId, party ?? 2);
    if (!out?.table) return null;
    const who = party ? `${party} log ke liye ` : '';
    if (out.freeNow) return `${who}table ${out.table} khali hai, abhi baitha sakte hain.`;
    return `${who}lagbhag ${out.minutes} minute, pehle table ${out.table} khali hoga.`;
  }

  /** @returns {Promise<string|null>} what to say, or null when this cannot answer it. */
  async function answer({ restaurantId, ask, transcript }) {
    if (ask.kind === 'advice') return null;
    if (ask.domain === 'sales') return sales(restaurantId, transcript);
    if (ask.domain === 'money' && ask.topic !== 'walkaway') return detail(restaurantId, transcript, { money: true });
    if (ask.domain === 'orders') return detail(restaurantId, transcript, { money: false });
    if (ask.domain === 'menu') return menu(restaurantId, transcript);
    if (ask.domain === 'tables' && ask.topic === 'wait') return wait(restaurantId, transcript);
    return null;
  }

  return { answer };
}
