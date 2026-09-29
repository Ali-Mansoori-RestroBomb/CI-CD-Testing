/**
 * Editorial policy for the blog, enforced at the moment a post tries to
 * publish.
 *
 * These rules used to live in website/lib/blog.test.js and worked by parsing
 * data/blog/posts.jsx as source text. Once posts live in MongoDB that file has
 * nothing to parse, so the rules would have died silently. They are here
 * instead, where they run against the post an editor is actually looking at.
 */

import { COMPETITOR_PATTERN, checkSeo } from '../cms/pure/seoRules.js';
import { tokenProblems } from '../cms/pure/tokens.js';

/** One competitor list for posts and pages alike; see cms/pure/seoRules.js. */
export { COMPETITOR_PATTERN };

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
 * Markup the site build refuses in a post body (website/lib/cms.js runs the
 * identical list in `assertPublishable`, against the exact bytes that ship).
 * MDX renders raw HTML as real elements, so each of these would reach the
 * live page. Refusing them here, where an editor can fix the post, stops one
 * bad body from failing every later site build until someone unpublishes it.
 *
 * The website cannot import this file (Next's build root is website/), so
 * the list is written twice; website/lib/blog.test.js asserts the two copies
 * are identical, pattern for pattern. Change both, or that test fails.
 *
 * A tag name is matched up to a word boundary: that catches the spread form
 * `<script{...{}} src=…>` and still lets `<scripts>` or "the script the
 * kitchen follows" through.
 */
export const UNSAFE_MARKUP = [
  [/<script\b/i, '<script> in the body'],
  [/<iframe\b/i, '<iframe> in the body'],
  [/<(object|embed)\b/i, '<object>/<embed> in the body'],
  [/<base\b/i, '<base> in the body'],
  [/<meta\b/i, '<meta> in the body'],
  [/<style\b/i, '<style> in the body'],
  [/<link\b/i, '<link> in the body'],
  [/\bon[a-z]+\s*=\s*["']/i, 'an inline event handler in the body'],
  [/javascript:/i, 'a javascript: URL in the body'],
];

/*
 * The website renders bodies with next-mdx-remote 6, which compiles through
 * @mdx-js/mdx 3 with remark-gfm added (app/blog/[slug]/page.js). The server
 * compiles with the same major version and the same plugin, so a body parses
 * here exactly when it parses in the build. Loaded lazily: this module is
 * imported by the BlogPost model at server start, and only a publish needs a
 * compiler.
 */
let compilerPromise = null;
function loadCompiler() {
  compilerPromise ??= Promise.all([import('@mdx-js/mdx'), import('remark-gfm')])
    .then(([mdx, gfm]) => ({ compile: mdx.compile, remarkGfm: gfm.default }));
  return compilerPromise;
}

/** Null when `body` compiles as MDX, else where and why it does not. */
export async function mdxCompileError(body) {
  const { compile, remarkGfm } = await loadCompiler();
  try {
    await compile(String(body), { remarkPlugins: [remarkGfm] });
    return null;
  } catch (err) {
    const start = err.place?.start || err.place;
    return {
      line: err.line ?? start?.line ?? null,
      column: err.column ?? start?.column ?? null,
      reason: String(err.reason || err.message || 'unknown parse error'),
    };
  }
}

/**
 * @param {object} post
 * @param {{ publishedSlugs?: string[] }} [context] slugs already published,
 *   used to catch a related link that would 404 mid-article.
 * @returns {Promise<{ ok: boolean, violations: Array<{rule: string, field: string, message: string}> }>}
 *   Async because checking the body means compiling it.
 */
export async function validateForPublish(post, { publishedSlugs = [] } = {}) {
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

  // The SEO fields added for the pages CMS share the pages' rules. Only the
  // new fields go through checkSeo — metaTitle/metaDescription are already
  // policed above, and checking them twice would report every problem twice.
  const route = `/blog/${post?.slug || ''}`;
  const seo = checkSeo(
    { canonical: post?.canonical, ogTitle: post?.ogTitle, ogDescription: post?.ogDescription, ogImage: post?.ogImage },
    { route },
  );
  for (const v of seo.errors) add(v.rule, v.field, v.message);

  // The build resolves {tokens} in metaTitle and metaDescription too
  // (website/lib/seo/meta.js postMetadata) and fails on one it cannot fill,
  // so a post must not publish with an unknown or /vs/-only token there.
  for (const field of ['metaTitle', 'metaDescription']) {
    for (const problem of tokenProblems(String(post?.[field] ?? ''), route)) add('bad_token', field, problem);
  }

  const body = String(post?.body ?? '');
  for (const [pattern, description] of UNSAFE_MARKUP) {
    if (pattern.test(body)) {
      add('unsafe_markup', 'body',
        `Not allowed in a post: ${description}. MDX renders it into the live page, so the site build refuses it too.`);
    }
  }

  if (body.trim()) {
    const parse = await mdxCompileError(body);
    if (parse) {
      const where = parse.line ? ` at line ${parse.line}${parse.column ? `, column ${parse.column}` : ''}` : '';
      add('mdx_invalid', 'body',
        `The body is not valid MDX${where}: ${parse.reason} A "<" or "{" meant as plain text must be escaped as "\\<" or "\\{".`);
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
