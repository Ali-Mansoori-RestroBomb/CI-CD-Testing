/**
 * Pure menu-item resolver for voice add_item. Resolution ladder, cheapest &
 * most-confident first — no LLM, no I/O:
 *   1. exact normalized name         ("cold coffee" -> Cold Coffee)
 *   2. explicit alias (item.aliases) ("frostbite"   -> Cold Coffee)   owner escape-hatch
 *   3. acronym of the real name      ("dbc"         -> Death by Chocolate)
 *   4. token-containment             ("chocolate"   -> Death by Chocolate; ambiguous if >1)
 *   5. fuzzy (normalized Levenshtein)("capuchino"   -> Cappuccino)     STT mishearings
 * Anything else is a miss. A phrase that matches several items on step 3/4 returns
 * { ambiguous:true, candidates:[...] } so the caller can ask which one — a wrong item
 * on a bill is worse than a one-tap clarify.
 *
 * Why this shape: restaurants brand items with flashy names ("Death by Chocolate",
 * "Frostbite") that staff/customers shorthand ("chocolate", "DBC", "the brownie").
 * Levenshtein alone can't bridge that gap; containment + acronym + per-store aliases,
 * all derived from the real menu, do — with near-zero owner setup.
 */
import { foldToken, foldPhrase } from './phonetic.js';

const FUZZY_THRESHOLD = 0.7;
const PHONETIC_FUZZY_THRESHOLD = 0.8; // phonetic space is already normalised, so demand more
const PHONETIC_MARGIN = 0.04; // two near-equal phonetic hits -> ambiguous, don't guess
const CONTAINMENT_SCORE = 0.85; // confident-but-not-exact; distinct from fuzzy scores
const PHON_EXACT_SCORE = 0.9;
const PHON_TOKEN_SCORE = 0.8;

// Connectives / size / filler / verbs that carry no item identity. Stripped before
// acronym + containment matching so "chocolate wala de do" reduces to ["chocolate"].
// Deliberately does NOT include flavour words (cold, hot, veg, masala) — those identify.
const NOISE_WORDS = new Set([
  'by', 'the', 'with', 'of', 'and', 'a', 'an', 'in', 'se', 'ka', 'ki', 'ke', 'n', 'x',
  'wala', 'wali', 'waala', 'waali', 'plate', 'ek', 'wala', 'one',
  'de', 'do', 'dena', 'dedo', 'dede', 'lao', 'lana', 'laga', 'lagao',
  'chahiye', 'chaiye', 'chahie', 'dijiye', 'milega', 'karo', 'kar',
  // connective/filler heard in real utterances ("SAATH MEIN ek pancake", "chai BHI",
  // "THEEK HAI ek cappuccino", "pancake ADD kar RAHA HUN")
  'saath', 'sath', 'mein', 'me', 'bhi', 'aur', 'please', 'pls', 'thoda', 'zara',
  'add', 'theek', 'hai', 'jaldi', 'raha', 'rahi', 'hun', 'hoon', 'han', 'abhi',
]);

// Generic word canonicalisation (English spelling ↔ menu shorthand) — NOT store-specific.
const WORD_CANON = { barbecue: 'bbq', barbeque: 'bbq', barbique: 'bbq' };
const canonToken = (t) => WORD_CANON[t] || t;

// Plural-tolerant token membership ("pancake" matches "Pancakes").
function tokenInSet(set, t) {
  return set.has(t) || set.has(t + 's') || (t.endsWith('s') && set.has(t.slice(0, -1)));
}

// Portion words: "omelette HALF" / "AADHA chicken". Not stripped in the primary pass
// (an item may literally be named "Full English Breakfast") — only in a retry pass,
// whose hit carries variantHint so the caller can open/route the variant picker.
const VARIANT_HINTS = new Set(['half', 'aadha', 'adha', 'full', 'pura', 'poora']);

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function significantTokens(normStr) {
  return normStr.split(' ').filter((t) => t && !NOISE_WORDS.has(t)).map(canonToken);
}

// Acronym from the significant tokens' first letters. Only meaningful for multi-word
// names (>=2 significant tokens) so "Cold Coffee" -> "cc", "Death by Chocolate" -> "dc".
function acronymOf(sigTokens) {
  if (sigTokens.length < 2) return null;
  return sigTokens.map((t) => t[0]).join('');
}

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array(n + 1);
  const cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = cur[j];
  }
  return prev[n];
}

function similarity(a, b) {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

export function buildMenuIndex(items = []) {
  const entries = items
    .filter((it) => it && it.name)
    .map((it) => {
      const normName = norm(it.name);
      const sig = significantTokens(normName);
      const phonSig = sig.map(foldToken).filter(Boolean);
      return {
        itemId: it._id,
        name: it.name,
        norm: normName,
        tokenSet: new Set(sig),
        sigTokens: sig,
        phonNorm: foldPhrase(normName),
        phonTokenSet: new Set(phonSig),
        aliases: Array.isArray(it.aliases) ? it.aliases.map(norm).filter(Boolean) : [],
      };
    });

  const byNorm = new Map(entries.map((e) => [e.norm, e]));

  // alias -> [entries]; acronym -> [entries]  (arrays: collisions become "ambiguous")
  const byAlias = new Map();
  const byAcronym = new Map();
  const pushMulti = (map, key, entry) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(entry);
  };
  for (const e of entries) {
    for (const al of e.aliases) pushMulti(byAlias, al, e);
    pushMulti(byAcronym, acronymOf(e.sigTokens), e);
  }

  const hit = (e, score, via) => ({ itemId: e.itemId, name: e.name, score, via });
  const ambiguous = (list) => ({
    ambiguous: true,
    candidates: list.map((e) => ({ itemId: e.itemId, name: e.name })),
  });
  const decide = (list, via) => (list.length === 1 ? hit(list[0], CONTAINMENT_SCORE, via) : ambiguous(list));

  function resolveOnce(phrase) {
    const p = norm(phrase);
    if (!p) return { miss: true, candidates: [] };

    // 1. exact
    const exact = byNorm.get(p);
    if (exact) return hit(exact, 1, 'exact');

    // 2. explicit owner alias
    if (byAlias.has(p)) return decide(byAlias.get(p), 'alias');

    // 3. acronym
    if (byAcronym.has(p)) return decide(byAcronym.get(p), 'acronym');

    // 4. token-containment — every significant spoken token appears in the item's tokens.
    // When several items contain the phrase, the one the phrase names COMPLETELY wins
    // ("cappuccino" prefers "Cappuccino" over "Iced Cappuccino").
    const sig = significantTokens(p);
    if (sig.length) {
      const matches = entries.filter((e) => sig.every((t) => tokenInSet(e.tokenSet, t)));
      if (matches.length > 1) {
        const whole = matches.filter((e) => e.sigTokens.length === sig.length);
        if (whole.length === 1) return hit(whole[0], CONTAINMENT_SCORE, 'token');
      }
      if (matches.length) return decide(matches, 'token');
    }

    // ---- phonetic space: absorbs accent/spelling variants the literal tiers missed.
    // Run on the noise-stripped phrase so filler never poisons the sound match
    // ("theek hai ek cappuccino bhi" → "cappuccino"). ----
    const pClean = sig.join(' ') || p;
    const phonP = foldPhrase(pClean);

    // 5. phonetic-exact — folded phrase equals a folded name
    if (phonP) {
      const pe = entries.filter((e) => e.phonNorm === phonP);
      if (pe.length) return (pe.length === 1 ? hit(pe[0], PHON_EXACT_SCORE, 'phon-exact') : ambiguous(pe));
    }

    // 6. phonetic-containment — every folded spoken token appears in the item's folded tokens
    const phonSig = sig.map(foldToken).filter(Boolean);
    if (phonSig.length) {
      const matches = entries.filter((e) => phonSig.every((t) => tokenInSet(e.phonTokenSet, t)));
      if (matches.length > 1) {
        const whole = matches.filter((e) => e.phonTokenSet.size === phonSig.length);
        if (whole.length === 1) return hit(whole[0], PHON_TOKEN_SCORE, 'phon-token');
      }
      if (matches.length) return (matches.length === 1 ? hit(matches[0], PHON_TOKEN_SCORE, 'phon-token') : ambiguous(matches));
    }

    // 7. phonetic-fuzzy — Levenshtein in phonetic space; ambiguous if top two are within a margin
    let pBest = null, pBestScore = 0, pSecond = 0;
    if (phonP) {
      for (const e of entries) {
        const s = similarity(phonP, e.phonNorm);
        if (s > pBestScore) { pSecond = pBestScore; pBestScore = s; pBest = e; }
        else if (s > pSecond) { pSecond = s; }
      }
      if (pBest && pBestScore >= PHONETIC_FUZZY_THRESHOLD) {
        if (pBestScore - pSecond < PHONETIC_MARGIN) {
          return { ambiguous: true, candidates: entries.filter((e) => pBestScore - similarity(phonP, e.phonNorm) < PHONETIC_MARGIN).map((e) => ({ itemId: e.itemId, name: e.name })) };
        }
        return hit(pBest, Number(pBestScore.toFixed(3)), 'phon-fuzzy');
      }
    }

    // 8. literal fuzzy on the noise-stripped string (final catch for odd STT errors)
    let best = null;
    let bestScore = 0;
    for (const e of entries) {
      const s = similarity(pClean, e.norm);
      if (s > bestScore) { bestScore = s; best = e; }
    }
    if (best && bestScore >= FUZZY_THRESHOLD) {
      return hit(best, Number(bestScore.toFixed(3)), 'fuzzy');
    }

    // Near-miss: all-but-one spoken token matches exactly ONE item ("bbq chicken pizza"
    // when only "BBQ Chicken" exists) → ask about it instead of a blank miss.
    if (sig.length >= 2) {
      const nearly = entries.filter((e) => {
        const hits = sig.filter((t) => tokenInSet(e.tokenSet, t)).length;
        return hits >= sig.length - 1 && hits >= 2;
      });
      if (nearly.length === 1) {
        return { ambiguous: true, nearMiss: true, candidates: [{ itemId: nearly[0].itemId, name: nearly[0].name }] };
      }
    }
    return { miss: true, candidates: best ? [{ name: best.name, score: Number(bestScore.toFixed(3)) }] : [] };
  }

  // Primary resolve; on a miss, retry once with portion words removed — the hit then
  // carries variantHint ("omelette half" → Omelette + hint 'half').
  function resolveWithVariant(phrase) {
    const first = resolveOnce(phrase);
    // A near-miss ask ("cold coffee half" ≈ Cold Coffee) still deserves the portion-word
    // retry — the exact hit with variantHint beats asking.
    if (!first.miss && !first.nearMiss) return first;
    const toks = norm(phrase).split(' ').filter(Boolean);
    const hints = toks.filter((t) => VARIANT_HINTS.has(t));
    if (!hints.length) return first;
    const rest = toks.filter((t) => !VARIANT_HINTS.has(t)).join(' ');
    if (!rest) return first;
    const second = resolveOnce(rest);
    if (second.miss) return first;
    return { ...second, variantHint: hints[0] };
  }

  return { resolve: resolveWithVariant };
}
