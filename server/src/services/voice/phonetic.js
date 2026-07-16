/**
 * Hinglish-tuned phonetic fold — pure, no I/O, no LLM. Collapses spelling/accent
 * variants of the SAME word to one key, so the resolver stops needing a hardcoded
 * list of every romanization Sarvam might emit:
 *   coffee = cofee = kofi        masala = masaala        paneer = panir
 *   roti = rotii                 samosa = samosaa        tikka = tika
 *
 * It is deliberately NOT a merger of different-but-confusable words (punch vs paanch
 * differ in vowel and stay distinct — those are a context problem, handled upstream).
 * The fold is applied to BOTH the menu vocabulary and the incoming transcript, so
 * matching happens in phonetic space. Exotic loanword pairs it can't merge exactly
 * (cappuccino vs kapuchino) land close enough for phonetic-fuzzy to catch.
 *
 * Rules, in order: affricate ch/chh -> one symbol; vowel digraphs canonicalised;
 * aspirated consonants -> plain; misc Indian-English swaps (ph->f, v/w, z->j, x->ks,
 * q->k, y->i); hard c -> k; vowel runs and doubled consonants collapsed.
 */
export function foldToken(word) {
  let s = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!s) return '';

  // Affricate ch/chh -> temp marker '2' so a later hard-c->k pass can't eat it.
  s = s.replace(/chh?/g, '2');
  // Vowel digraphs -> canonical single vowel (length + quality normalisation).
  s = s.replace(/ee/g, 'i').replace(/ei/g, 'i').replace(/oo/g, 'u').replace(/ou/g, 'u')
       .replace(/au/g, 'o').replace(/ai/g, 'e').replace(/ay/g, 'e');
  // Aspirated consonants -> plain (bh/dh/gh/kh/th) and ph -> f, sh -> s.
  s = s.replace(/ph/g, 'f').replace(/gh/g, 'g').replace(/kh/g, 'k')
       .replace(/bh/g, 'b').replace(/dh/g, 'd').replace(/th/g, 't').replace(/sh/g, 's');
  // Misc Indian-English equivalences.
  s = s.replace(/ck/g, 'k').replace(/x/g, 'ks').replace(/z/g, 'j')
       .replace(/q/g, 'k').replace(/w/g, 'v').replace(/y/g, 'i');
  // Remaining hard c -> k, then restore the affricate marker as 'c'.
  s = s.replace(/c/g, 'k').replace(/2/g, 'c');
  // Collapse vowel runs (aa->a) then doubled consonants (kk->k, pp->p).
  s = s.replace(/([aeiou])\1+/g, '$1').replace(/([^aeiou])\1+/g, '$1');
  return s;
}

export function foldTokens(tokens = []) {
  return tokens.map(foldToken).filter(Boolean);
}

export function foldPhrase(phrase) {
  return foldTokens(String(phrase || '').toLowerCase().split(/\s+/)).join(' ');
}
