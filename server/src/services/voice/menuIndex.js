/**
 * Pure menu-item resolver for voice add_item. Exact match first, then fuzzy
 * (normalized Levenshtein). No LLM, no I/O. Fuzzy threshold is deliberately
 * conservative — a wrong item on a bill is worse than a miss (which re-prompts).
 */
const FUZZY_THRESHOLD = 0.7;

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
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
    .map((it) => ({ itemId: it._id, name: it.name, norm: norm(it.name) }));
  const byNorm = new Map(entries.map((e) => [e.norm, e]));

  function resolve(phrase) {
    const p = norm(phrase);
    if (!p) return { miss: true, candidates: [] };
    const exact = byNorm.get(p);
    if (exact) return { itemId: exact.itemId, name: exact.name, score: 1 };
    let best = null;
    let bestScore = 0;
    for (const e of entries) {
      const s = similarity(p, e.norm);
      if (s > bestScore) { bestScore = s; best = e; }
    }
    if (best && bestScore >= FUZZY_THRESHOLD) {
      return { itemId: best.itemId, name: best.name, score: Number(bestScore.toFixed(3)) };
    }
    return { miss: true, candidates: best ? [{ name: best.name, score: Number(bestScore.toFixed(3)) }] : [] };
  }

  return { resolve };
}
