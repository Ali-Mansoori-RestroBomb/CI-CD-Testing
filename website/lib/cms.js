/**
 * The website's only link to the CMS: one token-gated JSON read at build time.
 *
 * Nothing here runs in a browser and nothing here talks to MongoDB. If this
 * endpoint is unreachable the build fails loudly, which is the point — the
 * alternative is silently shipping a blog with nothing in it.
 */

import http from 'node:http';
import https from 'node:https';

import { resolveTokens, tokenValues } from './seo/tokens.js';

const COMPETITOR_PATTERN = /\b(Petpooja|DotPe|POSist|Posist|Torqus)\b/;
const PUBLIC_TEXT_FIELDS = ['title', 'metaTitle', 'metaDescription'];

/**
 * MDX parses raw HTML as JSX, so these reach the built page as real elements.
 * Matching an opening tag name up to a word boundary (rather than requiring
 * whitespace or ">") catches a spread attribute too — `<script{...{}} src=…/>`
 * has no space or ">" after "script", only "{", but "t" -> "{" is still a
 * word boundary. Requiring whitespace/">" let that form through: v6 strips
 * the spread and leaves a clean, live `<script src=…>` in the built page.
 * The boundary still rejects a bare mention ("the script the kitchen
 * follows") and an unrelated tag whose name merely starts the same way
 * (`<scripts>`), because "script" continuing into "s" is not a boundary.
 *
 * This check is deliberately kept even though next-mdx-remote v6 disables MDX
 * *expressions* by default: v6 does not block raw JSX *elements*, so a
 * <script> or <iframe> in a post body still renders into the built page. The
 * two protections cover different attacks — see task-11-addendum.md §3.
 *
 * <base>, <meta>, <style> and <link> are document-level tags: a <base href>
 * retargets every relative link on the page, <meta httpEquiv="refresh">
 * redirects the reader, and <style>/<link> restyle it from anywhere.
 *
 * The server refuses the same list at publish (server/src/services/
 * blogPolicy.js `UNSAFE_MARKUP`), so a bad body is stopped where an editor
 * can fix it instead of failing every later build. This build cannot import
 * from server/, so the list is kept in both places and blog.test.js asserts
 * the two are identical. Change both together.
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

/** Shape a CMS post into what the page components already expect. */
export function normalizePost(post) {
  return {
    ...post,
    keywords: post.keywords || [],
    relatedSlugs: post.relatedSlugs || [],
    description: post.metaDescription || '',
  };
}

/**
 * The last gate before content becomes HTML. Deliberately redundant with the
 * server-side validator — this one runs against exactly the bytes that ship.
 *
 * A dangling related link (one that points at a slug not in this published
 * set) is NOT treated as a violation here — see task-11-addendum.md §4. An
 * editor unpublishing a post, or renaming a live post's slug, can leave
 * another already-published post pointing at a slug that is no longer in the
 * set, and neither action revalidates the posts that link to it. Throwing on
 * that would mean the very act of unpublishing a post (e.g. to fix a legal
 * problem) could wedge every later build. Instead we warn loudly and let
 * app/blog/[slug]/page.js drop the dead link at render time. The server-side
 * validator (blogPolicy.validateForPublish) still enforces this rule where a
 * human is present to fix it immediately.
 */
export function assertPublishable(posts, { preview = false } = {}) {
  if (!Array.isArray(posts) || posts.length === 0) {
    throw new Error('CMS returned no published posts — refusing to build a blog with nothing in it');
  }

  const slugs = new Set(posts.map((p) => p.slug));
  const problems = [];
  const markup = [];

  for (const post of posts) {
    for (const field of PUBLIC_TEXT_FIELDS) {
      const match = String(post[field] || '').match(COMPETITOR_PATTERN);
      if (match) problems.push(`${post.slug}: ${field} names a competitor ("${match[1]}")`);
    }
    if (/\|\s*RestroBomb/i.test(String(post.metaTitle || ''))) {
      problems.push(`${post.slug}: metaTitle repeats "| RestroBomb", which the layout template appends`);
    }
    for (const related of post.relatedSlugs || []) {
      if (!slugs.has(related)) {
        // Not a build failure — see the doc comment above. Visible in the
        // build log so it isn't a silent 404 mid-article.
        console.warn(
          `[cms] ${post.slug}: related link "${related}" is not published — dropped from the page`
        );
      }
    }
    for (const [pattern, description] of UNSAFE_MARKUP) {
      if (pattern.test(String(post.body || ''))) {
        markup.push(`${post.slug}: ${description}`);
      }
    }
  }

  // A preview shows posts still in review, which may not meet policy yet —
  // the editor is meant to see them. Unsafe markup is different: it is the
  // one thing that must never render, preview or not.
  if (preview && problems.length) {
    console.warn(`[cms] preview: these posts would not pass a live build:\n  - ${problems.join('\n  - ')}`);
  }
  const blocking = preview ? markup : [...problems, ...markup];
  if (blocking.length) {
    throw new Error(`Content policy violations:\n  - ${blocking.join('\n  - ')}`);
  }
}

/** Post text that postMetadata and the page resolve {tokens} in. */
const TOKEN_FIELDS = ['title', 'metaTitle', 'metaDescription', 'ogTitle', 'ogDescription'];

/**
 * A preview shows posts still in review, and nothing has checked those
 * against the build yet. One that could not render — unsafe markup in its
 * body, or a {token} that does not resolve on its /blog/ route — is left out
 * of the preview with a warning rather than failing everyone's preview.
 * Published posts are never dropped: assertPublishable still stops the build
 * on their unsafe markup, and a bad token in one still fails it loudly.
 * (MDX that will not compile is not detectable here.)
 */
export function dropUnbuildableReviews(posts) {
  if (!Array.isArray(posts)) return posts;
  return posts.filter((post) => {
    if (post?.status !== 'in_review') return true;
    const reasons = [];
    for (const [pattern, description] of UNSAFE_MARKUP) {
      if (pattern.test(String(post.body || ''))) reasons.push(description);
    }
    const values = tokenValues(`/blog/${post.slug}`);
    for (const field of TOKEN_FIELDS) {
      try {
        resolveTokens(post[field], values);
      } catch (err) {
        reasons.push(`${field}: ${err.message}`);
      }
    }
    if (reasons.length) {
      console.warn(`[cms] preview: "${post.slug}" (in review) is left out of the preview — ${reasons.join('; ')}`);
    }
    return reasons.length === 0;
  });
}

/**
 * A GET request that Next's App Router cannot see.
 *
 * The global `fetch` inside a Server Component is patched by Next to feed
 * two systems at once: dynamic-API tracking and the on-disk Data Cache.
 * Under `output: 'export'`, every route is forced to `dynamic = 'error'`;
 * a `fetch(..., { cache: 'no-store' })` marks its scope dynamic, and the
 * build throws `StaticGenBailoutError` — `generateStaticParams` runs in a
 * separate worker process from the page-render workers, so the module-level
 * `cached` variable in this file starts at `null` again in each one, and
 * every one of those workers hits the same `no-store` fetch.
 *
 * Making the fetch cacheable instead (dropping `no-store`, or
 * `dynamic = 'force-static'`) trades that loud crash for a silent one:
 * Next's Data Cache lives under `website/.next/cache/` and *persists between
 * builds on the production box*, because the deploy script reruns
 * `npm run build` in the same directory every time. A cached response means
 * a later build can replay a previous build's posts forever — a publish
 * that "succeeds" while the live site never changes.
 *
 * A plain `node:http`/`node:https` request is invisible to both of those
 * systems: it is not tracked as a dynamic API (no bailout) and it is never
 * written to the Data Cache (no staleness). It always makes one live
 * request, in whichever worker calls it, on every build.
 *
 * The trade-off for stepping outside Next's fetch is that nothing bounds it
 * either: Node's HTTP client has no default timeout, and this runs during
 * "Collecting page data", a static-generation phase with no watchdog of its
 * own (`staticPageGenerationTimeout` only covers the later export phase). A
 * CMS that accepts the connection and never responds would otherwise stall
 * the build until something outside Node kills it — in production, the
 * deploy runner's own timeout, holding the one-at-a-time build queue the
 * whole time it waits. CMS_REQUEST_TIMEOUT_MS exists to fail that loudly
 * and quickly instead.
 */
const CMS_REQUEST_TIMEOUT_MS = 30_000;

function requestJson(targetUrl, headers) {
  return new Promise((resolve, reject) => {
    const client = targetUrl.protocol === 'https:' ? https : http;
    const req = client.get(targetUrl, { headers }, (res) => {
      const chunks = [];
      // Once a response has started, a dropped connection surfaces on `res`,
      // not `req`. Unhandled, it either crashes the build worker or (Node
      // 24) leaves this promise pending forever with no timer left to fire.
      const midResponse = (reason) =>
        reject(new Error(`CMS content fetch failed mid-response: ${reason}`));
      res.on('error', (err) => midResponse(err.message));
      res.on('close', () => { if (!res.complete) midResponse('connection closed before the body finished'); });
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          statusText: res.statusMessage || '',
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.setTimeout(CMS_REQUEST_TIMEOUT_MS, () => {
      req.destroy(new Error(`CMS content fetch timed out after ${CMS_REQUEST_TIMEOUT_MS / 1000}s`));
    });
    req.on('error', reject);
    req.end();
  });
}

let cached = null;

export async function fetchPublishedPosts() {
  if (cached) return cached;

  const url = process.env.CMS_BUILD_URL;
  const token = process.env.CMS_BUILD_TOKEN;
  if (!url || !token) {
    throw new Error('CMS_BUILD_URL and CMS_BUILD_TOKEN must be set to build the site');
  }

  // A preview build (CMS_MODE=preview, set by the runner) also shows posts
  // waiting for review.
  const preview = process.env.CMS_MODE === 'preview';
  const targetUrl = new URL(`${url.replace(/\/$/, '')}/posts`);
  if (preview) targetUrl.searchParams.set('mode', 'preview');
  const { status, statusText, body } = await requestJson(targetUrl, { 'x-cms-build-token': token });
  if (status < 200 || status >= 300) {
    throw new Error(`CMS content fetch failed: ${status} ${statusText}`);
  }

  const { posts: fetched } = JSON.parse(body);
  const posts = preview ? dropUnbuildableReviews(fetched) : fetched;
  assertPublishable(posts, { preview });
  cached = posts.map(normalizePost);
  return cached;
}

export async function fetchPostBySlug(slug) {
  return (await fetchPublishedPosts()).find((p) => p.slug === slug) || null;
}
