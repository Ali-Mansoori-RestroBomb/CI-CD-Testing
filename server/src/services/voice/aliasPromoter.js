/**
 * The learning loop's write-back: when the SAME spoken phrase gets corrected (human
 * pick or LLM rescue) to the SAME menu item `threshold` times, promote the phrase to a
 * permanent per-store alias on MenuItem.aliases — the free deterministic tier then owns
 * it forever and the LLM/tap stops paying for it.
 *
 * Guards: phrase must be short (<= 4 tokens), not a filler word, and not already the
 * item's name/alias. Models are injected so the logic unit-tests without Mongo.
 */
const FILLER = /^(haan|haa|ha|han|haanji|ok|okay|yes|hmm+|pakka|theek|nahi|half|full|aadha|pura)$/i;

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

export function createAliasPromoter({ VoiceMiss, MenuItem, threshold = 2 }) {
  /**
   * → the promoted alias string, or null when nothing was promoted.
   * Call AFTER the corrected VoiceMiss row has been written.
   */
  async function maybePromote(restaurantId, itemId, rawPhrase) {
    const phrase = norm(rawPhrase);
    if (!phrase || phrase.length < 3) return null;
    const toks = phrase.split(' ');
    if (toks.length > 4 || toks.every((t) => FILLER.test(t))) return null;

    const n = await VoiceMiss.countDocuments({
      restaurantId, outcome: 'corrected', itemPhrase: phrase, chosenItemId: itemId,
    });
    if (n < threshold) return null;

    const item = await MenuItem.findOne({ _id: itemId, restaurantId }).select('name aliases').lean();
    if (!item) return null;
    if (norm(item.name) === phrase) return null;
    if ((item.aliases || []).some((a) => norm(a) === phrase)) return null;

    await MenuItem.updateOne({ _id: itemId, restaurantId }, { $addToSet: { aliases: phrase } });
    return phrase;
  }

  return { maybePromote, norm };
}
