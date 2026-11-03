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

/** Which period the question means. Null when it compares two, which is not a lookup. */
export function salesPeriod(transcript) {
  const t = normalize(transcript);
  if (/\b(zyada|jyada|kam|compare|versus|vs)\b|\bse\b.*\b(badha|ghata)\b/.test(t)) return null;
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

const RECIPE = /\b(recipe|recipes|ingredient|ingredients)\b|\bkaise ban|\bkya kya daal/;

export function makeAskAnswerer({ salesFor, suggestFor, parseMenuAsk, waitFor }) {
  async function sales(restaurantId, transcript) {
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
    if (ask.domain === 'menu') return menu(restaurantId, transcript);
    if (ask.domain === 'tables' && ask.topic === 'wait') return wait(restaurantId, transcript);
    return null;
  }

  return { answer };
}
