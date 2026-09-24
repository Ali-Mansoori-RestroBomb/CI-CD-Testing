/**
 * Every page's and post's <head> metadata, built one way. Next writes the
 * result into each page's static HTML at build time.
 *
 * The rules mirror server/src/cms/pure/seoRules.js; the canonical guard is
 * repeated here on purpose, so an off-domain canonical can never reach a
 * page even if one got past the server.
 */

import { SEO_DEFAULTS } from './defaults.js';
import { resolveTokens, tokenValues } from './tokens.js';
import { pageRecord } from '../content.js';
import { isPreview } from '../preview.js';

export const SITE_URL = 'https://restrobomb.com';
export const DEFAULT_OG_IMAGE = { url: '/og.png', width: 1200, height: 630, alt: 'RestroBomb — the restaurant OS with a brain' };
const OWN_DOMAIN = /^https:\/\/restrobomb\.com(\/\S*)?$/;

function field(seo, key, fallback) {
  const value = typeof seo?.[key] === 'string' ? seo[key].trim() : '';
  return value || fallback || '';
}

export function buildMetadata({ path, seo, defaults = {}, values = null, type = 'website', publishedTime }) {
  const r = (text) => (values ? resolveTokens(text, values) : text);

  const title = r(field(seo, 'metaTitle', defaults.metaTitle));
  const description = r(field(seo, 'metaDescription', defaults.metaDescription));
  const custom = field(seo, 'canonical');
  const canonical = custom && OWN_DOMAIN.test(custom) ? custom : `${SITE_URL}${path}`;
  const ogTitle = r(field(seo, 'ogTitle', defaults.ogTitle)) || title;
  const ogDescription = r(field(seo, 'ogDescription', defaults.ogDescription)) || description;
  const image = field(seo, 'ogImage', defaults.ogImage);
  const images = image ? [{ url: image }] : [DEFAULT_OG_IMAGE];

  const metadata = {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type,
      url: canonical,
      title: ogTitle,
      description: ogDescription,
      images,
      siteName: 'RestroBomb',
      locale: 'en_IN',
      ...(publishedTime ? { publishedTime } : {}),
    },
    twitter: { card: 'summary_large_image', title: ogTitle, description: ogDescription, images: images.map((i) => i.url) },
  };
  // A preview page is never indexed or followed, whatever the CMS says.
  if (isPreview()) metadata.robots = { index: false, follow: false };
  else if (seo?.noindex === true) metadata.robots = { index: false, follow: true };
  return metadata;
}

export function pageMetadata(route, { values = tokenValues(route) } = {}) {
  const defaults = SEO_DEFAULTS[route];
  if (!defaults) throw new Error(`No SEO defaults for route "${route}" — add it to lib/seo/defaults.js`);
  return buildMetadata({ path: route, seo: pageRecord(route)?.seo, defaults, values });
}

/**
 * Posts carry their own SEO fields. Tokens resolve with the values for the
 * post's own /blog/ route, so {competitorName} is not available; the server's
 * blog policy refuses an unknown or out-of-scope token at publish, and one
 * that slips through fails the build here, as it does for pages.
 */
export function postMetadata(post, { values } = {}) {
  const path = `/blog/${post.slug}`;
  return buildMetadata({
    path,
    seo: post,
    values: values || tokenValues(path),
    type: 'article',
    publishedTime: post.date || undefined,
  });
}
