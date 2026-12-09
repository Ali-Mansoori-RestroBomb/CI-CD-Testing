/**
 * One-time migration: data/blog/posts.jsx → BlogPost documents.
 *
 * Each post's Content component is rendered to static HTML, converted to
 * Markdown, and written to Mongo. The check that makes this trustworthy is at
 * the bottom: normalized plain text from the old render must equal normalized
 * plain text from the new MDX. A conversion that drops a paragraph fails the
 * migration rather than shipping quietly.
 *
 * Two more checks gate the write, both before anything touches the database:
 *  - every published post's document must pass the server's own
 *    `blogPolicy.validateForPublish` (a related link to a post that will not
 *    be published is dropped first — see the loop below — so this should
 *    always be clean, but the check is what proves it rather than assumes it)
 *  - if either check fails for any post, the run exits non-zero before the
 *    first write
 *
 * Idempotent: re-running only upserts current fields. It writes an "imported"
 * BlogPostRevision the first time a post is migrated, and never again — a
 * post that already has revisions (from this script or a later edit) gets no
 * new import revision on a re-run.
 *
 * Run it through tsx, NOT bare node: this script imports data/blog/posts.jsx,
 * and node cannot parse JSX.
 *   npx tsx scripts/migrate-blog-to-cms.mjs --dry-run
 *   npx tsx scripts/migrate-blog-to-cms.mjs
 */

import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

/** The three posts held back, with the reasons from website/lib/blog.test.js. */
export const HELD_POSTS = {
  'petpooja-vs-restrobomb':
    'Asserts things about a named competitor that we cannot stand behind publicly.',
  'best-restaurant-billing-software-india':
    'Asserts things about named competitors that we cannot stand behind publicly.',
  'mumbai-cafe-technology':
    'Invents customer reviews and presents them as real.',
};

const turndown = new TurndownService({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
});
turndown.use(gfm);

// Turndown already ignores `class` for every element it has a specific rule
// for (heading, link, list, paragraph, ...) — the old light-theme Tailwind
// classes never make it into the markdown, so no extra rule is needed to
// drop them. (An earlier version of this file added a generic
// `hasAttribute('class')` rule to be sure; it back-fired: it pre-empted
// turndown's own heading/link/list rules for any classed element, since a
// custom rule wins over a built-in one wherever both match, turning
// `<h2 class="...">Title</h2>` into bare "Title" and stripping links down to
// their text. Getting rid of it lets the built-in rules do their normal job.)
//
// The one default worth overriding: turndown's built-in bullet-list rule
// pads each marker to `- ` + three spaces (`options.bulletListMarker + '   '`)
// so continuation lines line up under a 4-char ordered-list prefix like
// "10. ". That is valid CommonMark, but it is not the single-space bullets
// this repo's markdown elsewhere uses, so list items get their own rule.
turndown.addRule('listItem', {
  filter: 'li',
  replacement: (content, node, options) => {
    content = content
      .replace(/^\n+/, '')
      .replace(/\n+$/, '\n')
      .replace(/\n/gm, '\n  ');
    let prefix = `${options.bulletListMarker} `;
    const parent = node.parentNode;
    if (parent && parent.nodeName === 'OL') {
      const start = parent.getAttribute('start');
      const index = Array.prototype.indexOf.call(parent.children, node);
      prefix = `${start ? Number(start) + index : index + 1}. `;
    }
    return prefix + content + (node.nextSibling && !/\n$/.test(content) ? '\n' : '');
  },
});

export function htmlToMdx(html) {
  return turndown.turndown(html).replace(/\n{3,}/g, '\n\n');
}

/** Comparable text: no markup, no markdown punctuation, no case, no runs of space. */
export function plainText(input) {
  return String(input)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#8377;/g, '₹').replace(/&rsquo;/g, '’').replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&mdash;/g, '—').replace(/&ndash;/g, '–').replace(/&nbsp;/g, ' ')
    // renderToStaticMarkup HTML-escapes a literal "&" in JSX text (e.g.
    // "Light & Healthy") to "&amp;"; Turndown's HTML parser decodes it back
    // to "&" on the MDX side, so the HTML side needs the same decoding here.
    .replace(/&amp;/g, '&')
    // The backslash Turndown inserts before a line-leading "1." etc., so it
    // isn't read back as an ordered-list marker (real posts.jsx content opens
    // numbered sections with "1. Replace..."), drops out clean rather than
    // becoming a space — a space there would leave "1 ." where the HTML side
    // has "1.".
    .replace(/\\/g, '')
    // A markdown link's URL is not text a reader ever saw — the HTML side
    // reduces `<a href="/features/x">Text</a>` to just "Text", so drop the
    // "(url)" half of "[Text](url)" before the generic punctuation strip
    // below turns the remaining brackets into text of their own.
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/[#*_`>|\[\]()-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/* The runner below is skipped when this file is imported by its test. */
if (process.argv[1]?.endsWith('migrate-blog-to-cms.mjs')) {
  // Addendum §2: load server/.env the same way site-build-runner.js does,
  // before anything below reads process.env. Not duplicated here — this is
  // the same side-effect module, imported by relative path.
  await import('../../server/src/scripts/loadServerEnv.js');

  const { renderToStaticMarkup } = await import('react-dom/server');
  const ReactModule = await import('react');
  const { createElement } = ReactModule;

  // posts.jsx (like the rest of this Next.js app) is written for the
  // automatic JSX runtime — no `import React` in the file, because Next's
  // own SWC compiler injects the react/jsx-runtime import for it. tsx
  // transforms .jsx through esbuild instead, and esbuild's JSX transform
  // defaults to the classic runtime (`<div/>` -> `React.createElement(...)`)
  // with no CLI or tsconfig switch this version of tsx forwards to change
  // that. Left alone, importing posts.jsx throws `ReferenceError: React is
  // not defined` on the first Content() call. A bare `React` identifier that
  // is free in a module still resolves through the outer Global Environment
  // Record, which is backed by `globalThis` — so setting the property here,
  // before posts.jsx is imported, satisfies the classic transform's
  // `React.createElement` calls without touching posts.jsx itself.
  globalThis.React = ReactModule.default ?? ReactModule;

  const { BLOG_POSTS } = await import('../data/blog/posts.jsx');
  const BlogPost = (await import('../../server/src/models/BlogPost.js')).default;
  const BlogPostRevision = (await import('../../server/src/models/BlogPostRevision.js')).default;
  const { validateForPublish } = await import('../../server/src/services/blogPolicy.js');

  // Addendum §1: connect through the model's own mongoose instance, not a
  // separately imported one — website/package.json does not declare
  // mongoose, and a second copy would connect the wrong instance.
  const mongoose = BlogPost.base;

  const dryRun = process.argv.includes('--dry-run');

  // Addendum §4: the final published set, computed once, up front — a post's
  // relatedSlugs can only point at posts that will still be live after this
  // migration, not at whatever the database happens to hold today.
  const publishedSlugs = new Set(
    Object.entries(BLOG_POSTS)
      .filter(([, post]) => !post.draft)
      .map(([slug]) => slug)
  );

  const contentFailures = [];
  const policyFailures = [];
  const posts = [];

  for (const [slug, post] of Object.entries(BLOG_POSTS)) {
    const html = renderToStaticMarkup(createElement(post.Content));
    const body = htmlToMdx(html);
    const contentOk = plainText(html) === plainText(body);

    if (!contentOk) {
      contentFailures.push(slug);
      console.error(`✗ ${slug}: text differs between the JSX render and the MDX`);
      continue;
    }
    console.log(`✓ ${slug} (${body.length} chars)`);

    const isPublished = !post.draft;
    const originalRelated = post.relatedSlugs || [];
    const droppedLinks = [];
    const relatedSlugs = isPublished
      ? originalRelated.filter((target) => {
          if (publishedSlugs.has(target)) return true;
          droppedLinks.push(target);
          console.log(`  dropped related link ${slug} -> ${target} (not published)`);
          return false;
        })
      : originalRelated;

    const doc = {
      slug,
      title: post.title,
      metaTitle: post.metaTitle,
      metaDescription: post.metaDescription,
      body,
      category: post.category,
      date: post.date,
      readTime: post.readTime,
      keywords: post.keywords || [],
      relatedSlugs,
      status: isPublished ? 'published' : 'draft',
      publishedAt: isPublished ? new Date(`${post.date}T00:00:00Z`) : null,
      policyHold: HELD_POSTS[slug]
        ? { held: true, reason: HELD_POSTS[slug] }
        : { held: false, reason: '' },
    };

    // Addendum §5: validate exactly what is about to be written, for every
    // post that will publish — before this script writes anything.
    if (isPublished) {
      const { ok, violations } = await validateForPublish(doc, { publishedSlugs: [...publishedSlugs] });
      if (ok) {
        console.log(`  ✓ policy: publishable`);
      } else {
        console.error(`  ✗ policy: ${slug} fails validateForPublish:`);
        for (const v of violations) console.error(`      [${v.rule}] ${v.message}`);
        policyFailures.push(slug);
      }
    }

    posts.push({ slug, doc, droppedLinks });
  }

  if (contentFailures.length) {
    console.error(`\n${contentFailures.length} post(s) lost text in conversion: ${contentFailures.join(', ')}`);
    process.exit(1);
  }

  if (policyFailures.length) {
    console.error(`\n${policyFailures.length} post(s) would fail to publish: ${policyFailures.join(', ')}`);
    process.exit(1);
  }

  console.log(
    `\nAll ${Object.keys(BLOG_POSTS).length} posts converted with no text lost; ` +
      `all ${publishedSlugs.size} published posts pass validateForPublish.`
  );

  if (dryRun) {
    console.log('\nDry run only — no database connection was made, nothing was written.');
    process.exit(0);
  }

  await mongoose.connect(process.env.MONGODB_URI);

  for (const { slug, doc, droppedLinks } of posts) {
    await BlogPost.updateOne({ slug }, { $set: doc }, { upsert: true });
    const saved = await BlogPost.findOne({ slug }).lean();

    // Addendum §3: one "imported" revision per post, only the first time.
    // A post that already has revisions — from a prior run of this script,
    // or from a real edit since — gets nothing written here, which is what
    // keeps a re-run idempotent and keeps this note from ever burying a
    // genuine edit history.
    const hasRevision = await BlogPostRevision.exists({ postId: saved._id });
    if (!hasRevision) {
      const note = droppedLinks.length
        ? `imported from data/blog/posts.jsx (dropped related links: ${droppedLinks.join(', ')})`
        : 'imported from data/blog/posts.jsx';
      await BlogPostRevision.create({
        postId: saved._id,
        snapshot: saved,
        note,
        aiGenerated: false,
        editedBy: null,
      });
    }
  }

  console.log(`\nMigrated ${Object.keys(BLOG_POSTS).length} posts.`);
  await mongoose.disconnect();
}
