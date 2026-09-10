/**
 * Editorial policy for the blog, enforced at the moment a post tries to
 * publish.
 *
 * These rules used to live in website/lib/blog.test.js and worked by parsing
 * data/blog/posts.jsx as source text. Once posts live in MongoDB that file has
 * nothing to parse, so the rules would have died silently. They are here
 * instead, where they run against the post an editor is actually looking at.
 */

export const COMPETITOR_PATTERN = /\b(Petpooja|DotPe|POSist|Posist|Torqus)\b/;

export const BLOG_CATEGORIES = ['Operations', 'Technology', 'Growth', 'Industry'];

/** Fields that must carry something before a post can go live. */
const REQUIRED = ['slug', 'title', 'metaTitle', 'metaDescription', 'body', 'date'];

/** The three fields that end up in a tab title or a search result. */
const PUBLIC_TEXT_FIELDS = ['title', 'metaTitle', 'metaDescription'];

/**
 * Copied verbatim from the "nothing still boasts about publishing full
 * pricing" test in website/lib/pricing.test.js. That test used to be the
 * only guard on this claim, scanning posts.jsx as source text — once content
 * moves into MongoDB, that scan sees nothing, so the rule has to run here
 * too, against the post an editor is actually looking at. Keep both: this one
 * covers everything that can reach the live site (including AI-drafted
 * copy), the other still guards the rest of the site's source files.
 */
const PRICING_BOAST_PATTERN = /(price|pricing|plan|number|cost)[^.\n]{0,60}\b(is on the (web)?site|published in full|every plan and (every )?(price|number)|without booking a call|no figure you have to book)/i;

/** Same four fields as the old file-wide scan: what the reader can see. */
const PRICING_BOAST_FIELDS = ['title', 'metaTitle', 'metaDescription', 'body'];

/**
 * @param {object} post
 * @param {{ publishedSlugs?: string[] }} [context] slugs already published,
 *   used to catch a related link that would 404 mid-article.
 * @returns {{ ok: boolean, violations: Array<{rule: string, field: string, message: string}> }}
 */
export function validateForPublish(post, { publishedSlugs = [] } = {}) {
  const violations = [];
  const add = (rule, field, message) => violations.push({ rule, field, message });

  if (post?.policyHold?.held) {
    add('policy_hold', 'policyHold',
      `This post is held from publishing: ${post.policyHold.reason || 'no reason recorded'}.`);
  }

  for (const field of REQUIRED) {
    if (!String(post?.[field] ?? '').trim()) {
      add('missing_field', field, `${field} is required before publishing.`);
    }
  }

  if (!BLOG_CATEGORIES.includes(post?.category)) {
    add('bad_category', 'category',
      `Category must be one of: ${BLOG_CATEGORIES.join(', ')}.`);
  }

  for (const field of PUBLIC_TEXT_FIELDS) {
    const match = String(post?.[field] ?? '').match(COMPETITOR_PATTERN);
    if (match) {
      add('competitor_named', field,
        `${field} names a competitor ("${match[1]}"). Published titles and metadata do not name competitors.`);
    }
  }

  if (/\|\s*RestroBomb/i.test(String(post?.metaTitle ?? ''))) {
    add('brand_repeated', 'metaTitle',
      'metaTitle repeats "| RestroBomb", which the root layout template already appends.');
  }

  for (const field of PRICING_BOAST_FIELDS) {
    const text = String(post?.[field] ?? '');
    for (const line of text.split('\n')) {
      if (PRICING_BOAST_PATTERN.test(line)) {
        add('pricing_boast', field,
          `${field} claims the site publishes full pricing, which is no longer true: "${line.trim().slice(0, 90)}"`);
      }
    }
  }

  const published = new Set(publishedSlugs);
  const dangling = (post?.relatedSlugs || []).filter((s) => s !== post.slug && !published.has(s));
  if (dangling.length) {
    add('related_unpublished', 'relatedSlugs',
      `Related links point at posts that are not published: ${dangling.join(', ')}. Each one is a 404 in the middle of an article.`);
  }

  return { ok: violations.length === 0, violations };
}
