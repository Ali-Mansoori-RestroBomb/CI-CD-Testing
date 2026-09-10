/** Fields derived from what a writer typed, so nobody has to type them twice. */

const WORDS_PER_MINUTE = 200;

/**
 * A URL slug from a post title. Returns '' for a title with nothing slug-able
 * in it — the caller decides what that means rather than getting a bare '-'.
 */
export function blogSlug(title) {
  return String(title ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')        // strip combining accents
    .replace(/[‘’'`]/g, '')       // apostrophes vanish; they don't become hyphens
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** "9 min read", counting prose words and ignoring markdown punctuation. */
export function readTimeFor(body) {
  const words = String(body ?? '')
    .replace(/[#*_>`\-\[\]()!|]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  return `${Math.max(1, Math.ceil(words / WORDS_PER_MINUTE))} min read`;
}
