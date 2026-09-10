/**
 * The website's only link to the CMS: one token-gated JSON read at build time.
 *
 * Nothing here runs in a browser and nothing here talks to MongoDB. If this
 * endpoint is unreachable the build fails loudly, which is the point — the
 * alternative is silently shipping a blog with nothing in it.
 */

const COMPETITOR_PATTERN = /\b(Petpooja|DotPe|POSist|Posist|Torqus)\b/;
const PUBLIC_TEXT_FIELDS = ['title', 'metaTitle', 'metaDescription'];

/**
 * MDX parses raw HTML as JSX, so these reach the built page as real elements.
 * Matching an opening tag rather than a bare word keeps prose about "the
 * script the kitchen follows" from failing a build.
 *
 * This check is deliberately kept even though next-mdx-remote v6 disables MDX
 * *expressions* by default: v6 does not block raw JSX *elements*, so a
 * <script> or <iframe> in a post body still renders into the built page. The
 * two protections cover different attacks — see task-11-addendum.md §3.
 */
const UNSAFE_MARKUP = [
  [/<script[\s>]/i, '<script> in the body'],
  [/<iframe[\s>]/i, '<iframe> in the body'],
  [/<object[\s>]|<embed[\s>]/i, '<object>/<embed> in the body'],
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
export function assertPublishable(posts) {
  if (!Array.isArray(posts) || posts.length === 0) {
    throw new Error('CMS returned no published posts — refusing to build a blog with nothing in it');
  }

  const slugs = new Set(posts.map((p) => p.slug));
  const problems = [];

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
        problems.push(`${post.slug}: ${description}`);
      }
    }
  }

  if (problems.length) {
    throw new Error(`Content policy violations:\n  - ${problems.join('\n  - ')}`);
  }
}

let cached = null;

export async function fetchPublishedPosts() {
  if (cached) return cached;

  const url = process.env.CMS_BUILD_URL;
  const token = process.env.CMS_BUILD_TOKEN;
  if (!url || !token) {
    throw new Error('CMS_BUILD_URL and CMS_BUILD_TOKEN must be set to build the site');
  }

  const response = await fetch(`${url.replace(/\/$/, '')}/posts`, {
    headers: { 'x-cms-build-token': token },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`CMS content fetch failed: ${response.status} ${response.statusText}`);
  }

  const { posts } = await response.json();
  assertPublishable(posts);
  cached = posts.map(normalizePost);
  return cached;
}

export async function fetchPostBySlug(slug) {
  return (await fetchPublishedPosts()).find((p) => p.slug === slug) || null;
}
