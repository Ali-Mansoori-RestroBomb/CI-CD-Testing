// client/src/pages/owner/voice/phoneticLite.js
// Mirror of server/src/services/voice/phonetic.js foldToken — keep the rules in sync.
// Collapses spelling/mishear variants of the same word to one key ("fool"/"full" -> "ful",
// "phul" -> "ful") so client-side variant/add-on answers survive STT spelling drift.
export function foldToken(word) {
  let s = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!s) return '';
  s = s.replace(/chh?/g, '2');
  s = s.replace(/ee/g, 'i').replace(/ei/g, 'i').replace(/oo/g, 'u').replace(/ou/g, 'u')
       .replace(/au/g, 'o').replace(/ai/g, 'e').replace(/ay/g, 'e');
  s = s.replace(/ph/g, 'f').replace(/gh/g, 'g').replace(/kh/g, 'k')
       .replace(/bh/g, 'b').replace(/dh/g, 'd').replace(/th/g, 't').replace(/sh/g, 's');
  s = s.replace(/ck/g, 'k').replace(/x/g, 'ks').replace(/z/g, 'j')
       .replace(/q/g, 'k').replace(/w/g, 'v').replace(/y/g, 'i');
  s = s.replace(/c/g, 'k').replace(/2/g, 'c');
  s = s.replace(/([aeiou])\1+/g, '$1').replace(/([^aeiou])\1+/g, '$1');
  return s;
}

/** Levenshtein distance capped at 2 (early exit) — enough for one-mishear tolerance. */
export function editDistanceLe(a, b, max = 1) {
  if (Math.abs(a.length - b.length) > max) return false;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return false;
    prev = cur;
  }
  return prev[n] <= max;
}
