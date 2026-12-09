/**
 * The address of a path on the preview site (preview.restrobomb.com, basic
 * auth, never indexed). WEBSITE_PREVIEW_URL moves it; anything that is not a
 * path — the "@shared" blocks — opens the preview's home page.
 */
export function previewUrl(path = '/') {
  const base = (process.env.WEBSITE_PREVIEW_URL || 'https://preview.restrobomb.com').replace(/\/+$/, '');
  return `${base}${String(path).startsWith('/') ? path : '/'}`;
}
