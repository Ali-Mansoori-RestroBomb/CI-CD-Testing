//
// Pure, side-effect-free helpers for the finder photo re-host job. No dotenv /
// mongoose / storage imports here so this module is safe to import in unit tests.
//

/**
 * Google `lh3.googleusercontent.com` photo URLs carry a path-style size token
 * after `=` (e.g. `=s1600-k-no`, `=w800-h600-k-no`). Replace it with `=w<width>`
 * so we fetch at the size we want — no resize library needed. Query-style URLs
 * (streetviewpixels) and non-google URLs are returned unchanged.
 * @param {string} url
 * @param {number} width
 * @returns {string}
 */
export function normalizeGooglePhotoUrl(url, width) {
  if (typeof url !== 'string' || !url) return url;
  if (url.includes('?')) return url;                       // query-style — leave alone
  if (!url.includes('googleusercontent.com')) return url;  // non-google — leave alone
  const eq = url.indexOf('=');
  const base = eq === -1 ? url : url.slice(0, eq);
  return `${base}=w${width}`;
}

/**
 * Stable, collision-free R2 object key for a place's photo.
 * @param {string} finderSlug @param {number} index @returns {string}
 */
export function r2KeyFor(finderSlug, index) {
  const safe = String(finderSlug).replace(/[^a-zA-Z0-9._-]/g, '-');
  return `finder/photos/${safe}/${index}.jpg`;
}

/**
 * Surgical no-clobber `$set` payload: ONLY the two new hosted fields. Never
 * includes `photoUrls` or any other key, so the original Google URLs survive.
 * @param {string[]} hostedUrls @param {Date} now @returns {object}
 */
export function buildHostedSet(hostedUrls, now) {
  return {
    'sources.google.photoUrlsHosted': hostedUrls,
    'sources.google.photosHostedAt': now,
  };
}

const MAX_PHOTOS = 5;
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Download up to 5 photos for a doc and upload each to object storage. I/O is
 * injected (`fetchImpl`, `putImpl`) so this is unit-testable without network/R2.
 * Per-photo failures are skipped, not fatal. Hero (index 0) is fetched at w1080,
 * gallery at w640.
 * @param {object} doc - has `finderSlug` and `sources.google.photoUrls`
 * @param {{fetchImpl: Function, putImpl: Function, limit?: number}} io
 * @returns {Promise<string[]>} hosted CDN urls (only successful, in order)
 */
export async function rehostDoc(doc, { fetchImpl, putImpl, limit = MAX_PHOTOS } = {}) {
  const g = (doc && doc.sources && doc.sources.google) || {};
  const urls = (g.photoUrls || []).slice(0, limit);
  const hosted = [];
  for (let i = 0; i < urls.length; i++) {
    const src = normalizeGooglePhotoUrl(urls[i], i === 0 ? 1080 : 640);
    try {
      const res = await fetchImpl(src);
      if (!res || !res.ok) continue;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) continue;
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length === 0 || body.length > MAX_BYTES) continue;
      const url = await putImpl({ key: r2KeyFor(doc.finderSlug, i), body, contentType: ct });
      if (url) hosted.push(url);
    } catch {
      // skip this photo; never fail the whole doc
    }
  }
  return hosted;
}
