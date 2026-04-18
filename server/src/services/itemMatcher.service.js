/**
 * Pure fuzzy-match helper for mapping our MenuItem ↔ Dyno catalog items.
 */

export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function ratio(a, b) {
  if (!a && !b) return 100;
  if (!a || !b) return 0;
  const longest = Math.max(a.length, b.length);
  const dist = levenshtein(a, b);
  return ((longest - dist) / longest) * 100;
}

function tokenSetRatio(na, nb) {
  const ta = new Set(na.split(' ').filter(Boolean));
  const tb = new Set(nb.split(' ').filter(Boolean));
  const inter = [...ta].filter((t) => tb.has(t)).sort().join(' ');
  const diffA = [...ta].filter((t) => !tb.has(t)).sort().join(' ');
  const diffB = [...tb].filter((t) => !ta.has(t)).sort().join(' ');
  const s1 = inter;
  const s2 = (inter + ' ' + diffA).trim();
  const s3 = (inter + ' ' + diffB).trim();
  return Math.max(ratio(s1, s2), ratio(s1, s3), ratio(s2, s3));
}

export function scoreMatch(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return 0;
  const full = ratio(na, nb);
  const tokenSet = tokenSetRatio(na, nb);
  return Math.round(Math.max(full, tokenSet));
}

const AUTO_THRESHOLD = 95;
const CONFIRM_THRESHOLD = 60;

function bucket(score) {
  if (score >= AUTO_THRESHOLD) return 'auto';
  if (score >= CONFIRM_THRESHOLD) return 'confirm';
  return 'manual';
}

export function bestMatches(ourMenu, dynoCatalog) {
  return ourMenu.map((m) => {
    let best = { id: null, score: 0 };
    for (const d of dynoCatalog) {
      const s = scoreMatch(m.name, d.name);
      if (s > best.score) best = { id: d.id, score: s };
    }
    const confidence = bucket(best.score);
    return {
      menuItemId: m._id,
      menuItemName: m.name,
      externalItemId: confidence === 'manual' ? null : best.id,
      score: best.score,
      confidence,
    };
  });
}

export default { normalize, scoreMatch, bestMatches };
