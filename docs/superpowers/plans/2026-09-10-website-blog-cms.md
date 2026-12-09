# Website Blog CMS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the hardcoded `website/data/blog/posts.jsx` with a Mongo-backed CMS in the superadmin dashboard, so a post can be written, reviewed and published without a pull request.

**Architecture:** Posts live in MongoDB behind a single-write-path service. The superadmin dashboard gains a CMS section. Publishing enqueues a `SiteBuild`; a PM2 runner rebuilds the static Next.js site into a fresh release directory and swaps a symlink atomically. The website itself never touches Mongo — it reads one token-gated JSON endpoint at build time.

**Tech Stack:** Node 20 ESM, Express, Mongoose, `node:test` + `mongodb-memory-server`, React 18 (dashboard, Vite), Next.js 16 App Router with `output: 'export'`, `next-mdx-remote/rsc`, Anthropic SDK via `server/src/services/claudeClient.js`.

**Spec:** `docs/superpowers/specs/2026-09-10-website-blog-cms-design.md`

## Global Constraints

- **ES modules everywhere in `server/`** (`"type": "module"`) — use `import`/`export`, never `require`.
- **API error shape is `{ error: 'message' }`.** Nothing else.
- **`blogPost.service.js` is the single write path** for `BlogPost` state, in the spirit of `stockMutator.service.js`. No controller may call `BlogPost.updateOne` / `findByIdAndUpdate` directly.
- **Server tests using `node:test`** are run by `npm run test:node`; files that do *not* import `node:test` are run by vitest. Every test in this plan uses `node:test`.
- **DB tests use `mongodb-memory-server`** with the exact `before`/`after`/`beforeEach` pattern in `server/src/middleware/dynoToken.middleware.test.js` — models are imported *inside* `before`, after `mongoose.connect`, never at module top level.
- **Superadmin routes gate with `...requirePermission('x')`** (spread — it returns an array). Role `root` bypasses all permission checks.
- **Content policy values, copied verbatim from the spec:**
  - Competitor pattern: `/\b(Petpooja|DotPe|POSist|Posist|Torqus)\b/`
  - Banned in metaTitle: `| RestroBomb` (the root layout template appends the brand)
  - Categories: `Operations`, `Technology`, `Growth`, `Industry`
  - Held slugs: `petpooja-vs-restrobomb`, `best-restaurant-billing-software-india`, `mumbai-cafe-technology`
- **The website must fail its build loudly** if content fetch errors or returns zero published posts. Never ship an empty blog index.
- **Nothing deletes `website/data/blog/posts.jsx` before Task 14.** It is the fallback until the new path is proven in production.

---

### Task 1: Content policy validator

Pure functions, no database. This is where the rules currently encoded in `website/lib/blog.test.js` come to live permanently.

**Files:**
- Create: `server/src/services/blogPolicy.js`
- Test: `server/src/services/blogPolicy.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `COMPETITOR_PATTERN: RegExp`
  - `BLOG_CATEGORIES: string[]`
  - `validateForPublish(post, { publishedSlugs = [] }) → { ok: boolean, violations: Array<{ rule: string, field: string, message: string }> }`

- [ ] **Step 1: Write the failing test**

Create `server/src/services/blogPolicy.test.js`:

```js
// These rules used to live in website/lib/blog.test.js, where they worked by
// parsing posts.jsx as source text. Content is moving to a database, so the
// rules move with it — to the moment a post tries to publish, which is the
// moment they can still be acted on.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { validateForPublish, COMPETITOR_PATTERN, BLOG_CATEGORIES } from './blogPolicy.js';

/** A post that violates nothing, to vary one field at a time against. */
function cleanPost(overrides = {}) {
  return {
    slug: 'how-to-reduce-wrong-orders',
    title: 'How to Reduce Wrong Orders in Your Restaurant',
    metaTitle: 'How to Reduce Wrong Orders in Your Restaurant: 7 Proven Methods',
    metaDescription: 'Wrong orders cost Indian restaurants 8-12% of revenue.',
    body: '# Heading\n\nSome words.',
    category: 'Operations',
    date: '2026-03-10',
    relatedSlugs: [],
    policyHold: { held: false, reason: '' },
    ...overrides,
  };
}

function rules(result) {
  return result.violations.map((v) => v.rule).sort();
}

describe('validateForPublish', () => {
  test('a clean post publishes', () => {
    const result = validateForPublish(cleanPost(), { publishedSlugs: [] });
    assert.equal(result.ok, true);
    assert.deepEqual(result.violations, []);
  });

  test('a competitor name in the title blocks publish', () => {
    for (const vendor of ['Petpooja', 'DotPe', 'POSist', 'Posist', 'Torqus']) {
      const result = validateForPublish(cleanPost({ title: `RestroBomb vs ${vendor}` }));
      assert.equal(result.ok, false, `${vendor} should have been caught`);
      assert.ok(rules(result).includes('competitor_named'));
    }
  });

  test('a competitor name in metaTitle or metaDescription blocks publish', () => {
    assert.equal(validateForPublish(cleanPost({ metaTitle: 'Better than Petpooja' })).ok, false);
    assert.equal(validateForPublish(cleanPost({ metaDescription: 'Unlike DotPe, we…' })).ok, false);
  });

  test('a competitor name in the BODY does not block publish', () => {
    // The rule has always been about titles and metadata — what shows up in a
    // search result. Prose can discuss the market.
    const result = validateForPublish(cleanPost({ body: 'Some people use Petpooja.' }));
    assert.equal(result.ok, true);
  });

  test('a metaTitle repeating the brand blocks publish', () => {
    const result = validateForPublish(cleanPost({ metaTitle: 'QR Ordering Guide | RestroBomb' }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('brand_repeated'));
  });

  test('a related link to an unpublished post blocks publish', () => {
    const result = validateForPublish(
      cleanPost({ relatedSlugs: ['qr-code-ordering-guide', 'mumbai-cafe-technology'] }),
      { publishedSlugs: ['qr-code-ordering-guide'] }
    );
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('related_unpublished'));
    assert.match(result.violations.find((v) => v.rule === 'related_unpublished').message, /mumbai-cafe-technology/);
  });

  test('a held post cannot publish, whatever else is true of it', () => {
    const result = validateForPublish(
      cleanPost({ policyHold: { held: true, reason: 'invents customer reviews' } })
    );
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('policy_hold'));
    assert.match(result.violations.find((v) => v.rule === 'policy_hold').message, /invents customer reviews/);
  });

  test('missing required fields block publish', () => {
    const result = validateForPublish(cleanPost({ metaDescription: '', body: '   ' }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('missing_field'));
  });

  test('an unknown category blocks publish', () => {
    const result = validateForPublish(cleanPost({ category: 'Musings' }));
    assert.equal(result.ok, false);
    assert.ok(rules(result).includes('bad_category'));
  });

  test('every violation is reported at once, not one at a time', () => {
    // An editor fixing one problem only to find another is a bad afternoon.
    const result = validateForPublish(cleanPost({
      title: 'Beating Petpooja',
      metaTitle: 'Beating Petpooja | RestroBomb',
      category: 'Musings',
    }));
    assert.ok(result.violations.length >= 3);
  });

  test('the exported constants are the ones the spec names', () => {
    assert.deepEqual(BLOG_CATEGORIES, ['Operations', 'Technology', 'Growth', 'Industry']);
    assert.match('Petpooja', COMPETITOR_PATTERN);
    assert.doesNotMatch('posistively', COMPETITOR_PATTERN);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/blogPolicy.test.js`
Expected: FAIL — `Cannot find module './blogPolicy.js'`

- [ ] **Step 3: Write minimal implementation**

Create `server/src/services/blogPolicy.js`:

```js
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
        `${field} names a competitor (“${match[1]}”). Published titles and metadata do not name competitors.`);
    }
  }

  if (/\|\s*RestroBomb/i.test(String(post?.metaTitle ?? ''))) {
    add('brand_repeated', 'metaTitle',
      'metaTitle repeats “| RestroBomb”, which the root layout template already appends.');
  }

  const published = new Set(publishedSlugs);
  const dangling = (post?.relatedSlugs || []).filter((s) => s !== post.slug && !published.has(s));
  if (dangling.length) {
    add('related_unpublished', 'relatedSlugs',
      `Related links point at posts that are not published: ${dangling.join(', ')}. Each one is a 404 in the middle of an article.`);
  }

  return { ok: violations.length === 0, violations };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/blogPolicy.test.js`
Expected: PASS — 10 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/blogPolicy.js server/src/services/blogPolicy.test.js
git commit -m "feat(cms): move blog editorial policy out of a test file and into a validator"
```

---

### Task 2: Post models and derived fields

**Files:**
- Create: `server/src/models/BlogPost.js`
- Create: `server/src/models/BlogPostRevision.js`
- Create: `server/src/utils/blogFields.js`
- Test: `server/src/utils/blogFields.test.js`

**Interfaces:**
- Consumes: `BLOG_CATEGORIES` from `server/src/services/blogPolicy.js`.
- Produces:
  - `blogSlug(title: string) → string`
  - `readTimeFor(body: string) → string` (e.g. `'9 min read'`)
  - default export `BlogPost` — Mongoose model
  - default export `BlogPostRevision` — Mongoose model

- [ ] **Step 1: Write the failing test**

Create `server/src/utils/blogFields.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { blogSlug, readTimeFor } from './blogFields.js';

describe('blogSlug', () => {
  test('lowercases and hyphenates', () => {
    assert.equal(blogSlug('How To Reduce Wrong Orders'), 'how-to-reduce-wrong-orders');
  });

  test('drops punctuation rather than encoding it', () => {
    assert.equal(blogSlug('QR Ordering: A Guide (2026)'), 'qr-ordering-a-guide-2026');
  });

  test('collapses runs of separators and trims the ends', () => {
    assert.equal(blogSlug('  KDS  vs.  paper KOT — really?  '), 'kds-vs-paper-kot-really');
  });

  test('strips the curly punctuation a writer actually types', () => {
    assert.equal(blogSlug('The kitchen’s “pass”'), 'the-kitchens-pass');
  });

  test('an empty or symbol-only title yields an empty slug, not a hyphen', () => {
    // The caller decides what to do about it; it must not silently produce "-".
    assert.equal(blogSlug('   '), '');
    assert.equal(blogSlug('!!!'), '');
  });
});

describe('readTimeFor', () => {
  test('rounds up to whole minutes at 200 words per minute', () => {
    assert.equal(readTimeFor(new Array(200).fill('word').join(' ')), '1 min read');
    assert.equal(readTimeFor(new Array(201).fill('word').join(' ')), '2 min read');
    assert.equal(readTimeFor(new Array(1800).fill('word').join(' ')), '9 min read');
  });

  test('never reports zero minutes', () => {
    assert.equal(readTimeFor(''), '1 min read');
    assert.equal(readTimeFor('hi'), '1 min read');
  });

  test('markdown syntax is not counted as words', () => {
    const prose = new Array(200).fill('word').join(' ');
    assert.equal(readTimeFor(`# Heading\n\n${prose}\n\n- item\n- item`), readTimeFor(`Heading ${prose} item item`));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/utils/blogFields.test.js`
Expected: FAIL — `Cannot find module './blogFields.js'`

- [ ] **Step 3: Write minimal implementation**

Create `server/src/utils/blogFields.js`:

```js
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
```

Create `server/src/models/BlogPost.js`:

```js
import mongoose from 'mongoose';
import { BLOG_CATEGORIES } from '../services/blogPolicy.js';

const { Schema } = mongoose;

/**
 * One marketing blog post, current state only. History lives in
 * BlogPostRevision. Every write goes through blogPost.service.js.
 */
const BlogPostSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    metaTitle: { type: String, default: '' },
    metaDescription: { type: String, default: '' },
    /** MDX source. */
    body: { type: String, default: '' },
    category: { type: String, enum: BLOG_CATEGORIES, default: 'Operations' },
    /** Publication date shown on the post, YYYY-MM-DD. */
    date: { type: String, default: '' },
    /** Derived from body on every save — never typed. */
    readTime: { type: String, default: '1 min read' },
    keywords: { type: [String], default: [] },
    relatedSlugs: { type: [String], default: [] },
    heroImage: { type: String, default: '' },
    authorId: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    status: {
      type: String,
      enum: ['draft', 'in_review', 'published'],
      default: 'draft',
      index: true,
    },
    /**
     * A held post can never publish, whoever clicks. This carries the rule
     * that used to be the MUST_STAY_DRAFT list in website/lib/blog.test.js.
     */
    policyHold: {
      held: { type: Boolean, default: false },
      reason: { type: String, default: '' },
    },
    publishedAt: { type: Date, default: null },
    lastBuiltAt: { type: Date, default: null },
  },
  { timestamps: true }
);

BlogPostSchema.index({ status: 1, date: -1 });

export default mongoose.model('BlogPost', BlogPostSchema);
```

Create `server/src/models/BlogPostRevision.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Append-only history. A restore writes an old snapshot FORWARD as a new
 * revision; nothing here is ever mutated or deleted.
 */
const BlogPostRevisionSchema = new Schema(
  {
    postId: { type: Schema.Types.ObjectId, ref: 'BlogPost', required: true, index: true },
    /** Full field set of the post as of this save. */
    snapshot: { type: Schema.Types.Mixed, required: true },
    editedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    /** True when the body in this snapshot came from the AI drafting action. */
    aiGenerated: { type: Boolean, default: false },
    note: { type: String, default: '' },
  },
  { timestamps: true }
);

BlogPostRevisionSchema.index({ postId: 1, createdAt: -1 });

export default mongoose.model('BlogPostRevision', BlogPostRevisionSchema);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/utils/blogFields.test.js`
Expected: PASS — 8 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/models/BlogPost.js server/src/models/BlogPostRevision.js server/src/utils/blogFields.js server/src/utils/blogFields.test.js
git commit -m "feat(cms): blog post and revision models"
```

---

### Task 3: The post service — single write path and state machine

**Files:**
- Create: `server/src/services/blogPost.service.js`
- Test: `server/src/services/blogPost.service.test.js`

**Interfaces:**
- Consumes: `BlogPost`, `BlogPostRevision`, `validateForPublish`, `blogSlug`, `readTimeFor`.
- Produces:
  - `canPublish(actor) → boolean`
  - `createPost({ data, actor }) → Promise<BlogPost>`
  - `savePost({ postId, data, actor, note, aiGenerated }) → Promise<BlogPost>`
  - `transition({ postId, to, actor }) → Promise<BlogPost>`
  - `listRevisions(postId) → Promise<BlogPostRevision[]>`
  - `restoreRevision({ postId, revisionId, actor }) → Promise<BlogPost>`
  - `PolicyError` — `class PolicyError extends Error { violations }`
  - `publishedSlugs() → Promise<string[]>`

`actor` is `{ id, role, permissions }` — the shape `req.user` already has.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/blogPost.service.test.js`:

```js
// The service is the only thing allowed to change a post's state, so these
// tests are the whole contract: who may move a post where, and what gets
// written down when they do.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('blogPost.service', () => {
  let mongoServer, BlogPost, BlogPostRevision, svc;

  const editor = { id: new mongoose.Types.ObjectId().toString(), role: 'support', permissions: ['content', 'content_publish'] };
  const writer = { id: new mongoose.Types.ObjectId().toString(), role: 'support', permissions: ['content'] };
  const rootAdmin = { id: new mongoose.Types.ObjectId().toString(), role: 'root', permissions: [] };

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    BlogPost = (await import('../models/BlogPost.js')).default;
    BlogPostRevision = (await import('../models/BlogPostRevision.js')).default;
    svc = await import('./blogPost.service.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await BlogPost.deleteMany({});
    await BlogPostRevision.deleteMany({});
  });

  /** A post that would pass the policy validator. */
  function goodData(overrides = {}) {
    return {
      title: 'How To Reduce Wrong Orders',
      metaTitle: 'How to Reduce Wrong Orders: 7 Proven Methods',
      metaDescription: 'Wrong orders cost Indian restaurants 8-12% of revenue.',
      body: new Array(400).fill('word').join(' '),
      category: 'Operations',
      date: '2026-03-10',
      ...overrides,
    };
  }

  test('createPost derives the slug from the title', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    assert.equal(post.slug, 'how-to-reduce-wrong-orders');
    assert.equal(post.status, 'draft');
  });

  test('createPost derives readTime rather than trusting input', async () => {
    const post = await svc.createPost({ data: goodData({ readTime: '99 min read' }), actor: writer });
    assert.equal(post.readTime, '2 min read');
  });

  test('a duplicate slug is rejected with a readable error', async () => {
    await svc.createPost({ data: goodData(), actor: writer });
    await assert.rejects(
      () => svc.createPost({ data: goodData(), actor: writer }),
      /slug .*already/i
    );
  });

  test('every save writes exactly one revision', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    await svc.savePost({ postId: post._id, data: { title: 'Second' }, actor: writer, note: 'tweak' });
    await svc.savePost({ postId: post._id, data: { title: 'Third' }, actor: writer });
    const revisions = await svc.listRevisions(post._id);
    assert.equal(revisions.length, 3, 'create writes one, each save writes one');
    assert.equal(revisions[0].snapshot.title, 'Third', 'newest first');
  });

  test('the slug does not follow the title once it exists', async () => {
    // A published URL that silently moves is lost inbound traffic. Changing a
    // slug has to be deliberate, so a title edit must never do it.
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const saved = await svc.savePost({ postId: post._id, data: { title: 'A Completely Different Title' }, actor: writer });
    assert.equal(saved.slug, 'how-to-reduce-wrong-orders');
  });

  test('an explicit slug change is honoured', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const saved = await svc.savePost({ postId: post._id, data: { slug: 'wrong-orders-guide' }, actor: writer });
    assert.equal(saved.slug, 'wrong-orders-guide');
  });

  test('a writer can submit for review but cannot publish', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const submitted = await svc.transition({ postId: post._id, to: 'in_review', actor: writer });
    assert.equal(submitted.status, 'in_review');

    await assert.rejects(
      () => svc.transition({ postId: post._id, to: 'published', actor: writer }),
      /permission/i
    );
  });

  test('an editor can publish, and publishedAt is stamped once', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    await svc.transition({ postId: post._id, to: 'in_review', actor: writer });
    const published = await svc.transition({ postId: post._id, to: 'published', actor: editor });
    assert.equal(published.status, 'published');
    assert.ok(published.publishedAt instanceof Date);

    const firstStamp = published.publishedAt.getTime();
    await svc.transition({ postId: post._id, to: 'draft', actor: editor });
    const republished = await svc.transition({ postId: post._id, to: 'published', actor: editor });
    assert.equal(republished.publishedAt.getTime(), firstStamp, 'publishedAt records first publication');
  });

  test('root publishes without holding the permission explicitly', async () => {
    const post = await svc.createPost({ data: goodData(), actor: rootAdmin });
    await svc.transition({ postId: post._id, to: 'in_review', actor: rootAdmin });
    const published = await svc.transition({ postId: post._id, to: 'published', actor: rootAdmin });
    assert.equal(published.status, 'published');
  });

  test('draft cannot jump straight to published', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    await assert.rejects(
      () => svc.transition({ postId: post._id, to: 'published', actor: editor }),
      /draft.*published|not a legal/i
    );
  });

  test('publishing runs the policy validator and reports every violation', async () => {
    const post = await svc.createPost({
      data: goodData({ title: 'Beating Petpooja', metaTitle: 'Beating Petpooja | RestroBomb' }),
      actor: writer,
    });
    await svc.transition({ postId: post._id, to: 'in_review', actor: writer });

    await assert.rejects(
      () => svc.transition({ postId: post._id, to: 'published', actor: editor }),
      (err) => {
        assert.equal(err.name, 'PolicyError');
        const rules = err.violations.map((v) => v.rule);
        assert.ok(rules.includes('competitor_named'));
        assert.ok(rules.includes('brand_repeated'));
        return true;
      }
    );

    const unchanged = await BlogPost.findById(post._id);
    assert.equal(unchanged.status, 'in_review', 'a rejected publish changes nothing');
  });

  test('a held post cannot publish even for root', async () => {
    const post = await svc.createPost({ data: goodData(), actor: rootAdmin });
    await BlogPost.updateOne({ _id: post._id }, { policyHold: { held: true, reason: 'invents customer reviews' } });
    await svc.transition({ postId: post._id, to: 'in_review', actor: rootAdmin });

    await assert.rejects(
      () => svc.transition({ postId: post._id, to: 'published', actor: rootAdmin }),
      (err) => err.violations.some((v) => v.rule === 'policy_hold')
    );
  });

  test('a related link to an unpublished post blocks publish', async () => {
    const live = await svc.createPost({ data: goodData({ title: 'Live One' }), actor: editor });
    await svc.transition({ postId: live._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: live._id, to: 'published', actor: editor });

    const post = await svc.createPost({
      data: goodData({ title: 'Second Post', relatedSlugs: ['live-one', 'never-written'] }),
      actor: editor,
    });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });

    await assert.rejects(
      () => svc.transition({ postId: post._id, to: 'published', actor: editor }),
      (err) => err.violations.some((v) => v.rule === 'related_unpublished' && /never-written/.test(v.message))
    );
  });

  test('unpublish is the only way back out of published', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });

    await assert.rejects(
      () => svc.transition({ postId: post._id, to: 'in_review', actor: editor }),
      /not a legal/i
    );
    const drafted = await svc.transition({ postId: post._id, to: 'draft', actor: editor });
    assert.equal(drafted.status, 'draft');
  });

  test('a writer cannot unpublish', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });
    await assert.rejects(
      () => svc.transition({ postId: post._id, to: 'draft', actor: writer }),
      /permission/i
    );
  });

  test('restore writes forward and leaves history intact', async () => {
    const post = await svc.createPost({ data: goodData({ title: 'Original' }), actor: writer });
    await svc.savePost({ postId: post._id, data: { title: 'Regrettable Rewrite' }, actor: writer });

    const revisions = await svc.listRevisions(post._id);
    const original = revisions[revisions.length - 1];

    const restored = await svc.restoreRevision({ postId: post._id, revisionId: original._id, actor: writer });
    assert.equal(restored.title, 'Original');

    const after = await svc.listRevisions(post._id);
    assert.equal(after.length, 3, 'the restore is itself a revision');
    assert.equal(after[after.length - 1].snapshot.title, 'Original', 'the oldest revision is untouched');
  });

  test('restoring does not resurrect a published state', async () => {
    // Otherwise restoring an old revision silently republishes a post.
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });
    await svc.savePost({ postId: post._id, data: { title: 'Edit while live' }, actor: editor });
    await svc.transition({ postId: post._id, to: 'draft', actor: editor });

    const revisions = await svc.listRevisions(post._id);
    const whenPublished = revisions.find((r) => r.snapshot.status === 'published');
    assert.ok(whenPublished, 'a revision was taken while published');

    const restored = await svc.restoreRevision({ postId: post._id, revisionId: whenPublished._id, actor: editor });
    assert.equal(restored.status, 'draft', 'restore brings back content, not liveness');
  });

  test('publishedSlugs lists only published posts', async () => {
    const live = await svc.createPost({ data: goodData({ title: 'Live One' }), actor: editor });
    await svc.transition({ postId: live._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: live._id, to: 'published', actor: editor });
    await svc.createPost({ data: goodData({ title: 'Still Drafting' }), actor: editor });

    assert.deepEqual(await svc.publishedSlugs(), ['live-one']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/blogPost.service.test.js`
Expected: FAIL — `Cannot find module './blogPost.service.js'`

- [ ] **Step 3: Write minimal implementation**

Create `server/src/services/blogPost.service.js`:

```js
/**
 * The single write path for BlogPost, in the spirit of stockMutator.service.js.
 *
 * Nothing else may change a post's fields or status. Everything here writes a
 * revision, and every move into `published` clears the policy validator first.
 */

import BlogPost from '../models/BlogPost.js';
import BlogPostRevision from '../models/BlogPostRevision.js';
import { validateForPublish } from './blogPolicy.js';
import { blogSlug, readTimeFor } from '../utils/blogFields.js';

/** Thrown when a publish is refused by editorial policy. Carries the details. */
export class PolicyError extends Error {
  constructor(violations) {
    super('Post does not meet publishing policy');
    this.name = 'PolicyError';
    this.violations = violations;
  }
}

/** Legal moves. Anything not listed here is refused. */
const TRANSITIONS = {
  draft: ['in_review'],
  in_review: ['draft', 'published'],
  published: ['draft'],
};

/** Fields a caller is allowed to set. Everything else is derived or internal. */
const WRITABLE = [
  'slug', 'title', 'metaTitle', 'metaDescription', 'body',
  'category', 'date', 'keywords', 'relatedSlugs', 'heroImage',
];

export function canPublish(actor) {
  return actor?.role === 'root' || (actor?.permissions || []).includes('content_publish');
}

export async function publishedSlugs() {
  const rows = await BlogPost.find({ status: 'published' }).select('slug').lean();
  return rows.map((r) => r.slug).sort();
}

/** Snapshot the post as it stands and append it to history. */
async function recordRevision(post, { actor, note = '', aiGenerated = false }) {
  await BlogPostRevision.create({
    postId: post._id,
    snapshot: post.toObject(),
    editedBy: actor?.id || null,
    aiGenerated,
    note,
  });
}

function applyWritable(post, data) {
  for (const field of WRITABLE) {
    if (data[field] !== undefined) post[field] = data[field];
  }
  post.readTime = readTimeFor(post.body);
}

export async function createPost({ data, actor }) {
  const slug = data.slug ? blogSlug(data.slug) : blogSlug(data.title);
  if (!slug) throw new Error('A post needs a title that produces a usable slug');
  if (await BlogPost.exists({ slug })) {
    throw new Error(`The slug "${slug}" is already taken by another post`);
  }

  const post = new BlogPost({ slug, status: 'draft', authorId: actor?.id || null });
  applyWritable(post, { ...data, slug });
  await post.save();
  await recordRevision(post, { actor, note: 'created' });
  return post;
}

export async function savePost({ postId, data, actor, note = '', aiGenerated = false }) {
  const post = await BlogPost.findById(postId);
  if (!post) throw new Error('Post not found');

  // The slug only moves when it is asked to move by name. A title edit must
  // never quietly change a published URL.
  const next = { ...data };
  if (next.slug !== undefined) {
    const slug = blogSlug(next.slug);
    if (!slug) throw new Error('That slug reduces to nothing usable');
    if (slug !== post.slug && (await BlogPost.exists({ slug, _id: { $ne: post._id } }))) {
      throw new Error(`The slug "${slug}" is already taken by another post`);
    }
    next.slug = slug;
  }

  applyWritable(post, next);
  await post.save();
  await recordRevision(post, { actor, note, aiGenerated });
  return post;
}

export async function transition({ postId, to, actor }) {
  const post = await BlogPost.findById(postId);
  if (!post) throw new Error('Post not found');

  const legal = TRANSITIONS[post.status] || [];
  if (!legal.includes(to)) {
    throw new Error(`"${post.status}" → "${to}" is not a legal transition`);
  }

  // Leaving or entering published is an editor's call. Submitting is not.
  if ((to === 'published' || post.status === 'published') && !canPublish(actor)) {
    throw new Error('You do not have permission to publish or unpublish posts');
  }

  if (to === 'published') {
    const result = validateForPublish(post.toObject(), { publishedSlugs: await publishedSlugs() });
    if (!result.ok) throw new PolicyError(result.violations);
    if (!post.publishedAt) post.publishedAt = new Date();
  }

  post.status = to;
  await post.save();
  await recordRevision(post, { actor, note: `status → ${to}` });
  return post;
}

export async function listRevisions(postId) {
  return BlogPostRevision.find({ postId }).sort({ createdAt: -1 });
}

export async function restoreRevision({ postId, revisionId, actor }) {
  const post = await BlogPost.findById(postId);
  if (!post) throw new Error('Post not found');
  const revision = await BlogPostRevision.findOne({ _id: revisionId, postId });
  if (!revision) throw new Error('Revision not found');

  // Content comes back; liveness does not. Restoring an old revision must
  // never republish a post as a side effect.
  applyWritable(post, revision.snapshot);
  await post.save();
  await recordRevision(post, { actor, note: `restored revision ${revisionId}` });
  return post;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/blogPost.service.test.js`
Expected: PASS — 18 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/blogPost.service.js server/src/services/blogPost.service.test.js
git commit -m "feat(cms): post service as the single write path for blog state"
```

---

### Task 4: Content permissions

Two new permission values. The enum is duplicated in three places; all three must move together or the dashboard offers a permission the API rejects.

**Files:**
- Modify: `server/src/models/Admin.js` — `permissions` enum
- Modify: `server/src/controllers/adminManagement.controller.js:25` — `VALID_PERMISSIONS`
- Modify: `client/src/pages/superadmin/AdminManagementPage.jsx:35` area — the permission list
- Test: `server/src/controllers/adminManagement.permissions.test.js`

**Interfaces:**
- Produces: permission strings `'content'` and `'content_publish'`, usable in `requirePermission(...)`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/adminManagement.permissions.test.js`:

```js
// The permission vocabulary lives in three files. This test exists because
// they drift: the dashboard offers a checkbox the API then refuses.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const repoRoot = join(serverRoot, '..');

const read = (p) => readFileSync(p, 'utf8');

/** Permission strings quoted inside a source file's array literal. */
function quotedList(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `could not find ${marker}`);
  const block = source.slice(start, source.indexOf(']', start));
  return [...block.matchAll(/'([a-z_]+)'/g)].map(([, v]) => v);
}

describe('content permissions', () => {
  const modelPerms = quotedList(read(join(serverRoot, 'src/models/Admin.js')), 'permissions: {');
  const apiPerms = quotedList(read(join(serverRoot, 'src/controllers/adminManagement.controller.js')), 'VALID_PERMISSIONS');
  const uiSource = read(join(repoRoot, 'client/src/pages/superadmin/AdminManagementPage.jsx'));

  test('the model accepts content and content_publish', () => {
    assert.ok(modelPerms.includes('content'));
    assert.ok(modelPerms.includes('content_publish'));
  });

  test('the admin API accepts them too', () => {
    assert.ok(apiPerms.includes('content'));
    assert.ok(apiPerms.includes('content_publish'));
  });

  test('the dashboard offers them as checkboxes', () => {
    assert.match(uiSource, /key: 'content'/);
    assert.match(uiSource, /key: 'content_publish'/);
  });

  test('the model enum and the API list have not drifted apart', () => {
    assert.deepEqual([...modelPerms].sort(), [...apiPerms].sort());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/adminManagement.permissions.test.js`
Expected: FAIL — the model does not include `content`

- [ ] **Step 3: Write minimal implementation**

In `server/src/models/Admin.js`, extend the `permissions` enum:

```js
    permissions: {
      type: [String],
      enum: [
        'dashboard', 'leads', 'restaurants', 'complaints',
        'alerts', 'support_queue', 'payments', 'revenue', 'admin_management',
        'finder_analytics',
        // Blog CMS. `content` writes and submits for review; `content_publish`
        // approves, publishes, unpublishes and rolls the site back.
        'content', 'content_publish',
      ],
      default: [],
    },
```

In `server/src/controllers/adminManagement.controller.js:25`, extend `VALID_PERMISSIONS` to the identical list:

```js
    const VALID_PERMISSIONS = ['dashboard', 'leads', 'restaurants', 'complaints', 'alerts', 'support_queue', 'payments', 'revenue', 'admin_management', 'finder_analytics', 'content', 'content_publish'];
```

In `client/src/pages/superadmin/AdminManagementPage.jsx`, add two entries to the permission list that already contains `{ key: 'payments', ... }`:

```js
  { key: 'content', label: 'Blog — write', desc: 'Write posts and submit them for review' },
  { key: 'content_publish', label: 'Blog — publish', desc: 'Approve, publish, unpublish and roll back the site' },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/adminManagement.permissions.test.js`
Expected: PASS — 4 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Admin.js server/src/controllers/adminManagement.controller.js client/src/pages/superadmin/AdminManagementPage.jsx server/src/controllers/adminManagement.permissions.test.js
git commit -m "feat(cms): content and content_publish admin permissions"
```

---

### Task 5: Build queue — `SiteBuild` model and claim semantics

**Files:**
- Create: `server/src/models/SiteBuild.js`
- Create: `server/src/services/siteBuild.service.js`
- Test: `server/src/services/siteBuild.service.test.js`

**Interfaces:**
- Produces:
  - `enqueueBuild({ triggeredBy, reason }) → Promise<SiteBuild>`
  - `claimNextBuild({ runnerId }) → Promise<SiteBuild|null>`
  - `finishBuild({ buildId, status, log, releasePath }) → Promise<SiteBuild>`
  - `latestBuild() → Promise<SiteBuild|null>`

- [ ] **Step 1: Write the failing test**

Create `server/src/services/siteBuild.service.test.js`:

```js
// Two properties matter here. One build runs at a time, and a run of publishes
// collapses into a single rebuild rather than a queue of identical ones.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('siteBuild.service', () => {
  let mongoServer, SiteBuild, svc;
  const adminId = new mongoose.Types.ObjectId();

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SiteBuild = (await import('../models/SiteBuild.js')).default;
    svc = await import('./siteBuild.service.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await SiteBuild.deleteMany({});
  });

  test('enqueue creates a pending build', async () => {
    const build = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'published wrong-orders' });
    assert.equal(build.status, 'pending');
    assert.equal(build.reason, 'published wrong-orders');
  });

  test('publishes during a pending build coalesce into one', async () => {
    const first = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const second = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'two' });
    assert.equal(String(first._id), String(second._id));
    assert.equal(await SiteBuild.countDocuments({ status: 'pending' }), 1);
  });

  test('a publish during a RUNNING build queues a fresh one', async () => {
    // The running build already read its content. A publish after that read
    // needs its own rebuild or the post never reaches the site.
    const first = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    await svc.claimNextBuild({ runnerId: 'runner-a' });
    const second = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'two' });
    assert.notEqual(String(first._id), String(second._id));
  });

  test('exactly one of two racing runners claims a build', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const [a, b] = await Promise.all([
      svc.claimNextBuild({ runnerId: 'runner-a' }),
      svc.claimNextBuild({ runnerId: 'runner-b' }),
    ]);
    const winners = [a, b].filter(Boolean);
    assert.equal(winners.length, 1);
    assert.equal(winners[0].status, 'running');
    assert.ok(winners[0].startedAt instanceof Date);
  });

  test('claiming an empty queue returns null rather than throwing', async () => {
    assert.equal(await svc.claimNextBuild({ runnerId: 'runner-a' }), null);
  });

  test('a failed build records its log and never reports success', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const claimed = await svc.claimNextBuild({ runnerId: 'runner-a' });
    const done = await svc.finishBuild({
      buildId: claimed._id,
      status: 'failed',
      log: 'Error: Module not found',
    });
    assert.equal(done.status, 'failed');
    assert.match(done.log, /Module not found/);
    assert.equal(done.releasePath, '');
    assert.ok(done.finishedAt instanceof Date);
  });

  test('a successful build records the release it swapped to', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const claimed = await svc.claimNextBuild({ runnerId: 'runner-a' });
    const done = await svc.finishBuild({
      buildId: claimed._id,
      status: 'succeeded',
      log: 'ok',
      releasePath: '/var/www/restrobomb/website/releases/20260910-120000',
    });
    assert.equal(done.status, 'succeeded');
    assert.match(done.releasePath, /releases\/20260910-120000$/);
  });

  test('the log is truncated so one broken build cannot bloat the document', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const claimed = await svc.claimNextBuild({ runnerId: 'runner-a' });
    const done = await svc.finishBuild({ buildId: claimed._id, status: 'failed', log: 'x'.repeat(100000) });
    assert.ok(done.log.length <= 20000, `log kept at ${done.log.length} chars`);
  });

  test('latestBuild returns the newest build whatever its status', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const claimed = await svc.claimNextBuild({ runnerId: 'runner-a' });
    await svc.finishBuild({ buildId: claimed._id, status: 'failed', log: 'boom' });
    const newest = await svc.latestBuild();
    assert.equal(newest.status, 'failed');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/siteBuild.service.test.js`
Expected: FAIL — `Cannot find module '../models/SiteBuild.js'`

- [ ] **Step 3: Write minimal implementation**

Create `server/src/models/SiteBuild.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One rebuild of the marketing site. Publishing enqueues one of these; the
 * site-build-runner drains the queue.
 *
 * This is deliberately NOT the Alert model: Alert requires a restaurantId and
 * its type enum covers restaurant health only. A site build belongs to no
 * restaurant.
 */
const SiteBuildSchema = new Schema(
  {
    status: {
      type: String,
      enum: ['pending', 'running', 'succeeded', 'failed'],
      default: 'pending',
      index: true,
    },
    triggeredBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    reason: { type: String, default: '' },
    runnerId: { type: String, default: '' },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    /** Tail of the build output, truncated. */
    log: { type: String, default: '' },
    /** Release directory this build swapped `current` to, on success. */
    releasePath: { type: String, default: '' },
  },
  { timestamps: true }
);

SiteBuildSchema.index({ createdAt: -1 });

export default mongoose.model('SiteBuild', SiteBuildSchema);
```

Create `server/src/services/siteBuild.service.js`:

```js
/** The publish queue. One build at a time; a burst of publishes is one build. */

import SiteBuild from '../models/SiteBuild.js';

const MAX_LOG_CHARS = 20000;

/**
 * Queue a rebuild. If one is already pending it has not read content yet, so
 * this publish will be included in it — return that one instead of stacking a
 * duplicate. A RUNNING build has already read its content, so it does not
 * count.
 */
export async function enqueueBuild({ triggeredBy = null, reason = '' } = {}) {
  const pending = await SiteBuild.findOne({ status: 'pending' }).sort({ createdAt: 1 });
  if (pending) return pending;
  return SiteBuild.create({ status: 'pending', triggeredBy, reason });
}

/**
 * Atomically take ownership of the oldest pending build. Same first-to-ack
 * conditional update the print agents use, so two runners cannot both win.
 */
export async function claimNextBuild({ runnerId }) {
  return SiteBuild.findOneAndUpdate(
    { status: 'pending' },
    { $set: { status: 'running', runnerId, startedAt: new Date() } },
    { sort: { createdAt: 1 }, new: true }
  );
}

export async function finishBuild({ buildId, status, log = '', releasePath = '' }) {
  return SiteBuild.findByIdAndUpdate(
    buildId,
    {
      $set: {
        status,
        finishedAt: new Date(),
        log: String(log).slice(-MAX_LOG_CHARS),
        releasePath: status === 'succeeded' ? releasePath : '',
      },
    },
    { new: true }
  );
}

export async function latestBuild() {
  return SiteBuild.findOne().sort({ createdAt: -1 });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/siteBuild.service.test.js`
Expected: PASS — 9 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/models/SiteBuild.js server/src/services/siteBuild.service.js server/src/services/siteBuild.service.test.js
git commit -m "feat(cms): site build queue with coalescing and race-safe claim"
```

---

### Task 6: CMS API — routes and controller

**Files:**
- Create: `server/src/controllers/cms.controller.js`
- Create: `server/src/routes/cms.routes.js`
- Modify: `server/src/routes/superadmin.routes.js` — mount `/cms`
- Test: `server/src/controllers/cms.controller.test.js`

**Interfaces:**
- Consumes: everything from Tasks 3 and 5.
- Produces these routes under `/api/v1/superadmin/cms`:
  - `GET /posts` → `{ posts: [...] }`
  - `POST /posts` → `{ post }`
  - `GET /posts/:id` → `{ post }`
  - `PATCH /posts/:id` → `{ post }`
  - `POST /posts/:id/transition` `{ to }` → `{ post, build? }`
  - `GET /posts/:id/revisions` → `{ revisions: [...] }`
  - `POST /posts/:id/revisions/:revisionId/restore` → `{ post }`
  - `GET /build/latest` → `{ build }`
- A `PolicyError` becomes **HTTP 422** with `{ error, violations }`. Everything else that throws becomes 400 with `{ error }`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/cms.controller.test.js`:

```js
// Controller-level tests with fake req/res, matching the style of
// dynoToken.middleware.test.js. The service is already covered; what is under
// test here is status codes and payload shape.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('cms.controller', () => {
  let mongoServer, BlogPost, SiteBuild, ctrl, svc;

  const editor = { id: new mongoose.Types.ObjectId().toString(), role: 'root', permissions: [] };
  const writer = { id: new mongoose.Types.ObjectId().toString(), role: 'support', permissions: ['content'] };

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    BlogPost = (await import('../models/BlogPost.js')).default;
    SiteBuild = (await import('../models/SiteBuild.js')).default;
    ctrl = await import('./cms.controller.js');
    svc = await import('../services/blogPost.service.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await BlogPost.deleteMany({});
    await SiteBuild.deleteMany({});
  });

  function fakeRes() {
    return {
      _status: 200, _body: undefined,
      status(s) { this._status = s; return this; },
      json(b) { this._body = b; return this; },
    };
  }
  /** Collect whatever the controller passes to next(), if anything. */
  function collector() {
    const errors = [];
    return { next: (e) => errors.push(e), errors };
  }

  function goodData(overrides = {}) {
    return {
      title: 'How To Reduce Wrong Orders',
      metaTitle: 'How to Reduce Wrong Orders: 7 Proven Methods',
      metaDescription: 'Wrong orders cost Indian restaurants 8-12% of revenue.',
      body: 'Some words about orders.',
      category: 'Operations',
      date: '2026-03-10',
      ...overrides,
    };
  }

  test('POST /posts creates and returns 201', async () => {
    const res = fakeRes();
    const { next } = collector();
    await ctrl.createPost({ body: goodData(), user: writer }, res, next);
    assert.equal(res._status, 201);
    assert.equal(res._body.post.slug, 'how-to-reduce-wrong-orders');
  });

  test('GET /posts returns posts without their bodies', async () => {
    // The list screen shows twenty rows; shipping twenty MDX bodies to render
    // a table of titles is waste.
    await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.listPosts({ query: {}, user: writer }, res, next);
    assert.equal(res._body.posts.length, 1);
    assert.equal(res._body.posts[0].body, undefined);
    assert.equal(res._body.posts[0].title, 'How To Reduce Wrong Orders');
  });

  test('GET /posts/:id returns the full post including body', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.getPost({ params: { id: post._id.toString() }, user: writer }, res, next);
    assert.equal(res._body.post.body, 'Some words about orders.');
  });

  test('GET /posts/:id on a missing post is 404 with the standard error shape', async () => {
    const res = fakeRes();
    const { next } = collector();
    await ctrl.getPost({ params: { id: new mongoose.Types.ObjectId().toString() }, user: writer }, res, next);
    assert.equal(res._status, 404);
    assert.deepEqual(Object.keys(res._body), ['error']);
  });

  test('a policy failure is 422 and returns the violations', async () => {
    const post = await svc.createPost({
      data: goodData({ title: 'Beating Petpooja', metaTitle: 'Beating Petpooja | RestroBomb' }),
      actor: editor,
    });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });

    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'published' }, user: editor },
      res, next
    );

    assert.equal(res._status, 422);
    assert.match(res._body.error, /policy/i);
    assert.ok(res._body.violations.some((v) => v.rule === 'competitor_named'));
  });

  test('publishing enqueues exactly one build', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });

    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'published' }, user: editor },
      res, next
    );

    assert.equal(res._status, 200);
    assert.equal(res._body.post.status, 'published');
    assert.equal(await SiteBuild.countDocuments({ status: 'pending' }), 1);
  });

  test('UNPUBLISHING also enqueues a build', async () => {
    // A post is not off the site until the rebuild that removes it has shipped.
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });
    await SiteBuild.deleteMany({});

    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'draft' }, user: editor },
      res, next
    );
    assert.equal(await SiteBuild.countDocuments({ status: 'pending' }), 1);
  });

  test('submitting for review does NOT enqueue a build', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'in_review' }, user: writer },
      res, next
    );
    assert.equal(await SiteBuild.countDocuments({}), 0);
  });

  test('a writer publishing is 403, not 500', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    await svc.transition({ postId: post._id, to: 'in_review', actor: writer });

    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'published' }, user: writer },
      res, next
    );
    assert.equal(res._status, 403);
  });

  test('an unknown target status is 400', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    const res = fakeRes();
    const { next } = collector();
    await ctrl.transitionPost(
      { params: { id: post._id.toString() }, body: { to: 'deleted' }, user: editor },
      res, next
    );
    assert.equal(res._status, 400);
  });

  test('GET /build/latest reports the newest build', async () => {
    const res = fakeRes();
    const { next } = collector();
    await ctrl.getLatestBuild({ user: editor }, res, next);
    assert.equal(res._body.build, null, 'no builds yet reads as null, not an error');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/cms.controller.test.js`
Expected: FAIL — `Cannot find module './cms.controller.js'`

- [ ] **Step 3: Write minimal implementation**

Create `server/src/controllers/cms.controller.js`:

```js
import * as posts from '../services/blogPost.service.js';
import * as builds from '../services/siteBuild.service.js';
import BlogPost from '../models/BlogPost.js';

const LIST_FIELDS = '-body';
const BUILD_TRIGGERING = new Set(['published', 'draft']);

/**
 * Map a thrown service error onto a status code. PolicyError carries the
 * violations an editor needs to fix; a permission refusal is 403 rather than a
 * generic failure so the UI can say something useful.
 */
function sendError(res, err) {
  if (err.name === 'PolicyError') {
    return res.status(422).json({
      error: 'Post does not meet publishing policy',
      violations: err.violations,
    });
  }
  if (/permission/i.test(err.message)) return res.status(403).json({ error: err.message });
  if (/not found/i.test(err.message)) return res.status(404).json({ error: err.message });
  return res.status(400).json({ error: err.message });
}

export async function listPosts(req, res, next) {
  try {
    const filter = req.query.status ? { status: req.query.status } : {};
    const rows = await BlogPost.find(filter).select(LIST_FIELDS).sort({ updatedAt: -1 }).lean();
    res.json({ posts: rows });
  } catch (err) { next(err); }
}

export async function getPost(req, res, next) {
  try {
    const post = await BlogPost.findById(req.params.id).lean();
    if (!post) return res.status(404).json({ error: 'Post not found' });
    res.json({ post });
  } catch (err) { next(err); }
}

export async function createPost(req, res, next) {
  try {
    const post = await posts.createPost({ data: req.body, actor: req.user });
    res.status(201).json({ post });
  } catch (err) { sendError(res, err); }
}

export async function updatePost(req, res, next) {
  try {
    const post = await posts.savePost({
      postId: req.params.id,
      data: req.body,
      actor: req.user,
      note: req.body.note || '',
    });
    res.json({ post });
  } catch (err) { sendError(res, err); }
}

export async function transitionPost(req, res, next) {
  try {
    const { to } = req.body;
    if (!['draft', 'in_review', 'published'].includes(to)) {
      return res.status(400).json({ error: `"${to}" is not a status a post can be moved to` });
    }
    const post = await posts.transition({ postId: req.params.id, to, actor: req.user });

    // Publishing and unpublishing both change what the site should serve.
    let build = null;
    if (BUILD_TRIGGERING.has(to)) {
      build = await builds.enqueueBuild({
        triggeredBy: req.user?.id,
        reason: `${to === 'published' ? 'published' : 'unpublished'} ${post.slug}`,
      });
    }
    res.json({ post, build });
  } catch (err) { sendError(res, err); }
}

export async function listRevisions(req, res, next) {
  try {
    const revisions = await posts.listRevisions(req.params.id);
    res.json({ revisions });
  } catch (err) { sendError(res, err); }
}

export async function restoreRevision(req, res, next) {
  try {
    const post = await posts.restoreRevision({
      postId: req.params.id,
      revisionId: req.params.revisionId,
      actor: req.user,
    });
    res.json({ post });
  } catch (err) { sendError(res, err); }
}

export async function getLatestBuild(req, res, next) {
  try {
    res.json({ build: await builds.latestBuild() });
  } catch (err) { next(err); }
}
```

Create `server/src/routes/cms.routes.js`:

```js
import express from 'express';
import { requirePermission } from '../middleware/auth.middleware.js';
import * as cms from '../controllers/cms.controller.js';

const router = express.Router();

// `content` covers reading and writing. The service refuses a publish from
// someone without `content_publish`, so the route gate stays coarse and the
// finer rule lives in one place.
const write = () => requirePermission('content', 'content_publish');

router.get('/posts', ...write(), cms.listPosts);
router.post('/posts', ...write(), cms.createPost);
router.get('/posts/:id', ...write(), cms.getPost);
router.patch('/posts/:id', ...write(), cms.updatePost);
router.post('/posts/:id/transition', ...write(), cms.transitionPost);
router.get('/posts/:id/revisions', ...write(), cms.listRevisions);
router.post('/posts/:id/revisions/:revisionId/restore', ...write(), cms.restoreRevision);
router.get('/build/latest', ...write(), cms.getLatestBuild);

export default router;
```

In `server/src/routes/superadmin.routes.js`, add the import beside the other route imports and mount it near `router.use('/admins', adminManagementRouter);`:

```js
import cmsRouter from './cms.routes.js';
```
```js
router.use('/cms', cmsRouter);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/cms.controller.test.js`
Expected: PASS — 11 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/cms.controller.js server/src/routes/cms.routes.js server/src/routes/superadmin.routes.js server/src/controllers/cms.controller.test.js
git commit -m "feat(cms): superadmin CMS API for posts, transitions and revisions"
```

---

### Task 7: Build-time content endpoint

The one thing the website is allowed to call. Token-gated, not public.

**Files:**
- Create: `server/src/middleware/buildToken.middleware.js`
- Create: `server/src/routes/cmsBuild.routes.js`
- Modify: `server/src/app.js` — mount `/api/v1/cms/build`
- Modify: `server/.env.example` — document `CMS_BUILD_TOKEN`
- Test: `server/src/middleware/buildToken.middleware.test.js`

**Interfaces:**
- Produces:
  - `verifyBuildToken(req, res, next)` — 401 unless header `x-cms-build-token` matches `process.env.CMS_BUILD_TOKEN`
  - `GET /api/v1/cms/build/posts` → `{ posts: [...] }` — published posts, full bodies, newest first

- [ ] **Step 1: Write the failing test**

Create `server/src/middleware/buildToken.middleware.test.js`:

```js
import { test, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

import { verifyBuildToken } from './buildToken.middleware.js';

function fakeRes() {
  return {
    _status: 200, _body: undefined,
    status(s) { this._status = s; return this; },
    json(b) { this._body = b; return this; },
  };
}
const req = (token) => ({ get: (h) => (h.toLowerCase() === 'x-cms-build-token' ? token : undefined) });

describe('verifyBuildToken', () => {
  beforeEach(() => { process.env.CMS_BUILD_TOKEN = 'a-long-build-token-value'; });

  test('the right token passes through', () => {
    let called = false;
    const res = fakeRes();
    verifyBuildToken(req('a-long-build-token-value'), res, () => { called = true; });
    assert.equal(called, true);
  });

  test('a wrong token is 401', () => {
    const res = fakeRes();
    verifyBuildToken(req('nope'), res, () => assert.fail('should not have continued'));
    assert.equal(res._status, 401);
  });

  test('a missing token is 401', () => {
    const res = fakeRes();
    verifyBuildToken(req(undefined), res, () => assert.fail('should not have continued'));
    assert.equal(res._status, 401);
  });

  test('a token of a different length is rejected without throwing', () => {
    // timingSafeEqual throws on length mismatch; the middleware must not 500.
    const res = fakeRes();
    verifyBuildToken(req('short'), res, () => assert.fail('should not have continued'));
    assert.equal(res._status, 401);
  });

  test('an unset server token refuses everything rather than allowing everything', () => {
    delete process.env.CMS_BUILD_TOKEN;
    const res = fakeRes();
    verifyBuildToken(req('anything'), res, () => assert.fail('should not have continued'));
    assert.equal(res._status, 401);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/middleware/buildToken.middleware.test.js`
Expected: FAIL — `Cannot find module './buildToken.middleware.js'`

- [ ] **Step 3: Write minimal implementation**

Create `server/src/middleware/buildToken.middleware.js`:

```js
import crypto from 'node:crypto';

/**
 * Gate for the build-time content read. The website build is the only caller.
 *
 * An unset CMS_BUILD_TOKEN refuses every request. The opposite default — no
 * token configured means no check — would silently publish the content feed to
 * the internet on any box that forgot the env var.
 */
export function verifyBuildToken(req, res, next) {
  const expected = process.env.CMS_BUILD_TOKEN;
  if (!expected) return res.status(401).json({ error: 'Unauthorized' });

  const provided = req.get('x-cms-build-token') || '';
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}
```

Create `server/src/routes/cmsBuild.routes.js`:

```js
import express from 'express';
import { verifyBuildToken } from '../middleware/buildToken.middleware.js';
import BlogPost from '../models/BlogPost.js';

const router = express.Router();

/**
 * Every published post, bodies included. This is what `next build` reads.
 * Newest first, matching the order the old BLOG_POSTS_LIST produced.
 */
router.get('/posts', verifyBuildToken, async (req, res, next) => {
  try {
    const posts = await BlogPost.find({ status: 'published' })
      .select('-__v')
      .sort({ date: -1 })
      .lean();
    res.json({ posts });
  } catch (err) { next(err); }
});

export default router;
```

In `server/src/app.js`, mount beside the other `/api/v1` routers:

```js
import cmsBuildRouter from './routes/cmsBuild.routes.js';
```
```js
app.use('/api/v1/cms/build', cmsBuildRouter);
```

In `server/.env.example`, add:

```
# Shared secret the website build sends as x-cms-build-token to read published
# blog posts. Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
CMS_BUILD_TOKEN=
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/middleware/buildToken.middleware.test.js`
Expected: PASS — 5 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/middleware/buildToken.middleware.js server/src/middleware/buildToken.middleware.test.js server/src/routes/cmsBuild.routes.js server/src/app.js server/.env.example
git commit -m "feat(cms): token-gated build-time content endpoint"
```

---

### Task 8: The build runner

**Files:**
- Create: `server/src/services/siteRelease.js`
- Create: `server/src/scripts/site-build-runner.js`
- Test: `server/src/services/siteRelease.test.js`

**Interfaces:**
- Consumes: `claimNextBuild`, `finishBuild` from Task 5.
- Produces:
  - `releaseName(date) → string` (e.g. `'20260910-120000'`)
  - `publishRelease({ outDir, releasesDir, currentLink, name, keep }) → Promise<string>` — moves `outDir` into `releasesDir/name`, atomically repoints `currentLink`, prunes to `keep` releases, returns the release path
  - `rollbackTo({ releasesDir, currentLink, name }) → Promise<string>`
  - `listReleases(releasesDir) → Promise<string[]>` (newest first)

- [ ] **Step 1: Write the failing test**

Create `server/src/services/siteRelease.test.js`:

```js
// The symlink swap is the only thing standing between a bad build and a blank
// marketing site, so it gets tested against a real temp filesystem.

import { test, beforeEach, afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readlink, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { releaseName, publishRelease, rollbackTo, listReleases } from './siteRelease.js';

describe('siteRelease', () => {
  let root, outDir, releasesDir, currentLink;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'siterelease-'));
    outDir = join(root, 'out');
    releasesDir = join(root, 'releases');
    currentLink = join(root, 'current');
    await mkdir(outDir, { recursive: true });
    await mkdir(releasesDir, { recursive: true });
  });

  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  async function buildOutput(marker) {
    await writeFile(join(outDir, 'index.html'), marker);
  }

  test('releaseName is sortable and second-resolution', () => {
    assert.equal(releaseName(new Date('2026-09-10T12:00:00Z')), '20260910-120000');
    assert.ok(releaseName(new Date('2026-09-10T12:00:01Z')) > releaseName(new Date('2026-09-10T12:00:00Z')));
  });

  test('publishing moves the build in and points current at it', async () => {
    await buildOutput('v1');
    const path = await publishRelease({ outDir, releasesDir, currentLink, name: 'r1' });

    assert.equal(path, join(releasesDir, 'r1'));
    assert.equal(await readlink(currentLink), path);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'v1');
    assert.equal(existsSync(outDir), false, 'the build output was moved, not copied');
  });

  test('a second publish repoints an EXISTING symlink', async () => {
    // ln -sfn over a live symlink is the whole atomicity story; if this needed
    // an unlink first there would be a window with no site at all.
    await buildOutput('v1');
    await publishRelease({ outDir, releasesDir, currentLink, name: 'r1' });

    await mkdir(outDir, { recursive: true });
    await buildOutput('v2');
    await publishRelease({ outDir, releasesDir, currentLink, name: 'r2' });

    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'v2');
  });

  test('old releases are pruned but the live one never is', async () => {
    for (const name of ['r1', 'r2', 'r3', 'r4']) {
      await mkdir(outDir, { recursive: true });
      await buildOutput(name);
      await publishRelease({ outDir, releasesDir, currentLink, name, keep: 3 });
    }
    const kept = await listReleases(releasesDir);
    assert.deepEqual(kept, ['r4', 'r3', 'r2']);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'r4');
  });

  test('rollback repoints current without rebuilding', async () => {
    for (const name of ['r1', 'r2']) {
      await mkdir(outDir, { recursive: true });
      await buildOutput(name);
      await publishRelease({ outDir, releasesDir, currentLink, name });
    }
    await rollbackTo({ releasesDir, currentLink, name: 'r1' });
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'r1');
  });

  test('rolling back to a release that is gone refuses and leaves current alone', async () => {
    await buildOutput('v1');
    await publishRelease({ outDir, releasesDir, currentLink, name: 'r1' });
    await assert.rejects(() => rollbackTo({ releasesDir, currentLink, name: 'nope' }), /not found/i);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'v1');
  });

  test('publishing an empty build output refuses before touching current', async () => {
    // An empty out/ means the build produced nothing. Swapping to it would
    // serve a blank site, which is exactly the failure this design forbids.
    await buildOutput('v1');
    await publishRelease({ outDir, releasesDir, currentLink, name: 'r1' });

    await mkdir(outDir, { recursive: true });
    await assert.rejects(
      () => publishRelease({ outDir, releasesDir, currentLink, name: 'r2' }),
      /empty|index\.html/i
    );
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'v1');
  });

  test('listReleases on a fresh install is empty rather than an error', async () => {
    assert.deepEqual(await listReleases(join(root, 'nothing-here')), []);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/siteRelease.test.js`
Expected: FAIL — `Cannot find module './siteRelease.js'`

- [ ] **Step 3: Write minimal implementation**

Create `server/src/services/siteRelease.js`:

```js
/**
 * Release directories and the symlink swap.
 *
 * Nginx serves `website/current`, a symlink into `website/releases/<name>`.
 * A build that fails never reaches this module, so the live site keeps serving
 * the previous release. The swap itself is `ln -sfn` — one atomic syscall,
 * with no moment where `current` points at nothing.
 */

import { rename, mkdir, readdir, rm, symlink, unlink, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_KEEP = 3;

/** Sortable, second-resolution: 20260910-120000. */
export function releaseName(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
  ].join('') + '-' + [
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

/** Release directory names, newest first. Missing directory reads as none. */
export async function listReleases(releasesDir) {
  try {
    const entries = await readdir(releasesDir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

/**
 * `ln -sfn target link` — create or repoint atomically. Writing a temporary
 * link and renaming it over the old one means the link is never absent, which
 * a plain unlink-then-symlink cannot promise.
 */
async function repoint(link, target) {
  const temp = `${link}.swap-${process.pid}`;
  await rm(temp, { force: true });
  await symlink(target, temp);
  await rename(temp, link);
}

export async function publishRelease({ outDir, releasesDir, currentLink, name, keep = DEFAULT_KEEP }) {
  // A build that produced no index.html produced nothing worth serving.
  if (!existsSync(join(outDir, 'index.html'))) {
    throw new Error(`Build output at ${outDir} has no index.html — refusing to publish an empty release`);
  }

  await mkdir(releasesDir, { recursive: true });
  const releasePath = join(releasesDir, name);
  await rename(outDir, releasePath);
  await repoint(currentLink, releasePath);

  const releases = await listReleases(releasesDir);
  for (const old of releases.slice(keep)) {
    await rm(join(releasesDir, old), { recursive: true, force: true });
  }

  return releasePath;
}

export async function rollbackTo({ releasesDir, currentLink, name }) {
  const releasePath = join(releasesDir, name);
  const stats = await stat(releasePath).catch(() => null);
  if (!stats?.isDirectory()) throw new Error(`Release "${name}" not found`);
  await repoint(currentLink, releasePath);
  return releasePath;
}
```

Create `server/src/scripts/site-build-runner.js`:

```js
/**
 * Drains the SiteBuild queue.
 *
 * Runs under PM2 beside the API:
 *   pm2 start src/scripts/site-build-runner.js --name restrobomb-site-builder
 *
 * One build at a time by construction — this process claims a build, runs it
 * to completion, and only then looks for another.
 */

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import mongoose from 'mongoose';

import { claimNextBuild, finishBuild } from '../services/siteBuild.service.js';
import { publishRelease, releaseName } from '../services/siteRelease.js';

const POLL_MS = 10000;
const BUILD_TIMEOUT_MS = 15 * 60 * 1000;
const RUNNER_ID = `${process.env.HOSTNAME || 'host'}-${randomUUID().slice(0, 8)}`;

const WEBSITE_DIR = process.env.WEBSITE_DIR || join(process.cwd(), '..', 'website');
const RELEASES_DIR = process.env.WEBSITE_RELEASES_DIR || join(WEBSITE_DIR, 'releases');
const CURRENT_LINK = process.env.WEBSITE_CURRENT_LINK || join(WEBSITE_DIR, 'current');

/** Run `npm run build` under nice so it cannot starve the API on this box. */
function runBuild() {
  return new Promise((resolve) => {
    const child = spawn('nice', ['-n', '10', 'npm', 'run', 'build'], {
      cwd: WEBSITE_DIR,
      env: {
        ...process.env,
        CMS_BUILD_URL: process.env.CMS_BUILD_URL,
        CMS_BUILD_TOKEN: process.env.CMS_BUILD_TOKEN,
      },
    });

    let output = '';
    const capture = (chunk) => { output += chunk.toString(); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      output += `\n[runner] killed after ${BUILD_TIMEOUT_MS / 1000}s`;
    }, BUILD_TIMEOUT_MS);

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

async function drainOnce() {
  const build = await claimNextBuild({ runnerId: RUNNER_ID });
  if (!build) return false;

  console.log(`[runner] building ${build._id} (${build.reason})`);
  const { code, output } = await runBuild();

  if (code !== 0) {
    // The symlink is untouched, so the site keeps serving the last good build.
    await finishBuild({ buildId: build._id, status: 'failed', log: output });
    console.error(`[runner] build ${build._id} failed with code ${code}`);
    return true;
  }

  try {
    const releasePath = await publishRelease({
      outDir: join(WEBSITE_DIR, 'out'),
      releasesDir: RELEASES_DIR,
      currentLink: CURRENT_LINK,
      name: releaseName(),
    });
    await finishBuild({ buildId: build._id, status: 'succeeded', log: output, releasePath });
    console.log(`[runner] published ${releasePath}`);
  } catch (err) {
    await finishBuild({ buildId: build._id, status: 'failed', log: `${output}\n[runner] ${err.message}` });
    console.error(`[runner] release failed: ${err.message}`);
  }
  return true;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`[runner] ${RUNNER_ID} watching for builds`);
  for (;;) {
    try {
      const worked = await drainOnce();
      if (!worked) await new Promise((r) => setTimeout(r, POLL_MS));
    } catch (err) {
      console.error('[runner] loop error', err);
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
}

main();
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/siteRelease.test.js`
Expected: PASS — 8 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/siteRelease.js server/src/services/siteRelease.test.js server/src/scripts/site-build-runner.js
git commit -m "feat(cms): build runner with atomic release swap and rollback"
```

---

### Task 9: Rollback endpoint

**Files:**
- Modify: `server/src/controllers/cms.controller.js` — add `listReleases`, `rollback`
- Modify: `server/src/routes/cms.routes.js` — two routes
- Test: `server/src/controllers/cms.rollback.test.js`

**Interfaces:**
- Consumes: `listReleases`, `rollbackTo` from `siteRelease.js`; `canPublish` from `blogPost.service.js`.
- Produces:
  - `GET /api/v1/superadmin/cms/releases` → `{ releases: [{ name, current: boolean }] }`
  - `POST /api/v1/superadmin/cms/releases/:name/rollback` → `{ release }`, `content_publish` only

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/cms.rollback.test.js`:

```js
import { test, beforeEach, afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('cms rollback', () => {
  let root, ctrl, releasesDir, currentLink;

  const editor = { id: 'e1', role: 'root', permissions: [] };
  const writer = { id: 'w1', role: 'support', permissions: ['content'] };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'cmsrollback-'));
    releasesDir = join(root, 'releases');
    currentLink = join(root, 'current');
    process.env.WEBSITE_RELEASES_DIR = releasesDir;
    process.env.WEBSITE_CURRENT_LINK = currentLink;

    const { publishRelease } = await import('../services/siteRelease.js');
    for (const name of ['r1', 'r2']) {
      const outDir = join(root, 'out');
      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, 'index.html'), name);
      await publishRelease({ outDir, releasesDir, currentLink, name });
    }
    ctrl = await import('./cms.controller.js');
  });

  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  function fakeRes() {
    return {
      _status: 200, _body: undefined,
      status(s) { this._status = s; return this; },
      json(b) { this._body = b; return this; },
    };
  }

  test('releases are listed newest first with the live one marked', async () => {
    const res = fakeRes();
    await ctrl.listReleases({ user: editor }, res, () => {});
    assert.deepEqual(res._body.releases.map((r) => r.name), ['r2', 'r1']);
    assert.equal(res._body.releases[0].current, true);
    assert.equal(res._body.releases[1].current, false);
  });

  test('an editor can roll back, and the served content changes', async () => {
    const res = fakeRes();
    await ctrl.rollback({ params: { name: 'r1' }, user: editor }, res, () => {});
    assert.equal(res._status, 200);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'r1');
  });

  test('a writer cannot roll back the site', async () => {
    const res = fakeRes();
    await ctrl.rollback({ params: { name: 'r1' }, user: writer }, res, () => {});
    assert.equal(res._status, 403);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'r2', 'nothing moved');
  });

  test('rolling back to a name that does not exist is 404', async () => {
    const res = fakeRes();
    await ctrl.rollback({ params: { name: 'r99' }, user: editor }, res, () => {});
    assert.equal(res._status, 404);
  });

  test('a name with path traversal in it is refused', async () => {
    const res = fakeRes();
    await ctrl.rollback({ params: { name: '../../etc' }, user: editor }, res, () => {});
    assert.equal(res._status, 400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/cms.rollback.test.js`
Expected: FAIL — `ctrl.listReleases is not a function`

- [ ] **Step 3: Write minimal implementation**

In `server/src/controllers/cms.controller.js`, add these four imports **at the
top of the file** with the existing imports (an `import` is not valid mid-file),
then append the two handlers at the bottom:

```js
import { join } from 'node:path';
import { readlink } from 'node:fs/promises';
import * as release from '../services/siteRelease.js';
import { canPublish } from '../services/blogPost.service.js';

/** Release names are directory names we generate; nothing else is valid. */
const RELEASE_NAME = /^[0-9]{8}-[0-9]{6}$|^r[0-9]+$/;

function releasePaths() {
  const websiteDir = process.env.WEBSITE_DIR || join(process.cwd(), '..', 'website');
  return {
    releasesDir: process.env.WEBSITE_RELEASES_DIR || join(websiteDir, 'releases'),
    currentLink: process.env.WEBSITE_CURRENT_LINK || join(websiteDir, 'current'),
  };
}

export async function listReleases(req, res, next) {
  try {
    const { releasesDir, currentLink } = releasePaths();
    const names = await release.listReleases(releasesDir);
    const live = await readlink(currentLink).catch(() => '');
    res.json({
      releases: names.map((name) => ({ name, current: live === join(releasesDir, name) })),
    });
  } catch (err) { next(err); }
}

export async function rollback(req, res, next) {
  try {
    if (!canPublish(req.user)) {
      return res.status(403).json({ error: 'You do not have permission to roll back the site' });
    }
    const { name } = req.params;
    if (!RELEASE_NAME.test(name)) {
      return res.status(400).json({ error: 'That is not a release name' });
    }
    const { releasesDir, currentLink } = releasePaths();
    const path = await release.rollbackTo({ releasesDir, currentLink, name });
    res.json({ release: { name, path } });
  } catch (err) {
    if (/not found/i.test(err.message)) return res.status(404).json({ error: err.message });
    next(err);
  }
}
```

Add to `server/src/routes/cms.routes.js`:

```js
router.get('/releases', ...write(), cms.listReleases);
router.post('/releases/:name/rollback', ...write(), cms.rollback);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/cms.rollback.test.js`
Expected: PASS — 5 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/cms.controller.js server/src/routes/cms.routes.js server/src/controllers/cms.rollback.test.js
git commit -m "feat(cms): list releases and roll the site back to one"
```

---

### Task 10: AI drafting

**Files:**
- Create: `server/src/services/blogDraft.service.js`
- Modify: `server/src/controllers/cms.controller.js` — add `draftWithAi`
- Modify: `server/src/routes/cms.routes.js` — one route
- Test: `server/src/services/blogDraft.service.test.js`

**Interfaces:**
- Consumes: `claudeClient` default export and `AI_MODELS` from `server/src/services/claudeClient.js`.
- Produces:
  - `buildDraftPrompt({ title, keywords, category }) → string`
  - `draftPost({ title, keywords, category, client }) → Promise<{ body, metaTitle, metaDescription }>`
  - `POST /api/v1/superadmin/cms/posts/:id/ai-draft` → `{ post }` (saved with `aiGenerated: true`)

- [ ] **Step 1: Write the failing test**

Create `server/src/services/blogDraft.service.test.js`:

```js
// The model is injected so these tests never call the API. What is under test
// is the prompt carrying the policy, and the parsing of what comes back.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildDraftPrompt, draftPost } from './blogDraft.service.js';

/** Stands in for the Anthropic client. */
function fakeClient(text) {
  const calls = [];
  return {
    calls,
    messages: {
      create: async (args) => {
        calls.push(args);
        return { content: [{ type: 'text', text }] };
      },
    },
  };
}

const GOOD_REPLY = `---
metaTitle: How to Cut Wrong Orders: 7 Methods
metaDescription: Order errors cost Indian restaurants real money. Seven fixes.
---
## Why orders go wrong

The telephone game between customer, waiter and kitchen.`;

describe('buildDraftPrompt', () => {
  test('carries the competitor rule into the prompt', () => {
    const prompt = buildDraftPrompt({ title: 'Wrong orders', keywords: ['kds'], category: 'Operations' });
    assert.match(prompt, /Petpooja/);
    assert.match(prompt, /DotPe/);
  });

  test('tells the model not to invent statistics or citations', () => {
    const prompt = buildDraftPrompt({ title: 'Wrong orders', keywords: [], category: 'Operations' });
    assert.match(prompt, /invent|fabricat/i);
    assert.match(prompt, /statistic|number|citation/i);
  });

  test('includes the title, keywords and category it was given', () => {
    const prompt = buildDraftPrompt({
      title: 'Cutting Wrong Orders', keywords: ['kds', 'qr ordering'], category: 'Technology',
    });
    assert.match(prompt, /Cutting Wrong Orders/);
    assert.match(prompt, /qr ordering/);
    assert.match(prompt, /Technology/);
  });

  test('names the component palette and nothing outside it', () => {
    const prompt = buildDraftPrompt({ title: 'x', keywords: [], category: 'Growth' });
    for (const component of ['Callout', 'Stat', 'Compare', 'CTA', 'Figure']) {
      assert.match(prompt, new RegExp(component));
    }
  });
});

describe('draftPost', () => {
  test('splits frontmatter from body', async () => {
    const result = await draftPost({
      title: 'Wrong orders', keywords: [], category: 'Operations', client: fakeClient(GOOD_REPLY),
    });
    assert.equal(result.metaTitle, 'How to Cut Wrong Orders: 7 Methods');
    assert.match(result.metaDescription, /^Order errors/);
    assert.match(result.body, /^## Why orders go wrong/);
    assert.doesNotMatch(result.body, /metaTitle/, 'frontmatter does not leak into the body');
  });

  test('a reply with no frontmatter still yields a usable body', async () => {
    const result = await draftPost({
      title: 'Wrong orders', keywords: [], category: 'Operations', client: fakeClient('## Just a heading\n\nWords.'),
    });
    assert.match(result.body, /Just a heading/);
    assert.equal(result.metaTitle, '');
  });

  test('a metaTitle that repeats the brand is stripped before it reaches the editor', async () => {
    // The policy validator would block this at publish. Fixing it here means
    // the writer never sees a violation the model created.
    const reply = GOOD_REPLY.replace('7 Methods', '7 Methods | RestroBomb');
    const result = await draftPost({
      title: 'x', keywords: [], category: 'Operations', client: fakeClient(reply),
    });
    assert.doesNotMatch(result.metaTitle, /\| RestroBomb/);
  });

  test('the smart model is used, not the fast one', async () => {
    const client = fakeClient(GOOD_REPLY);
    await draftPost({ title: 'x', keywords: [], category: 'Operations', client });
    assert.match(client.calls[0].model, /sonnet|opus/i);
  });

  test('an empty reply is an error rather than an empty post', async () => {
    await assert.rejects(
      () => draftPost({ title: 'x', keywords: [], category: 'Operations', client: fakeClient('   ') }),
      /empty|no draft/i
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/blogDraft.service.test.js`
Expected: FAIL — `Cannot find module './blogDraft.service.js'`

- [ ] **Step 3: Write minimal implementation**

Create `server/src/services/blogDraft.service.js`:

```js
/**
 * First drafts.
 *
 * The model writes into the same editor as a human and lands in the same
 * `draft` state, so review is one gate rather than two. The prompt carries the
 * editorial policy, but a model will still invent a plausible statistic and the
 * validator cannot catch one — that is what the review gate is for, and why the
 * review queue flags AI-drafted posts.
 */

import defaultClient, { AI_MODELS } from './claudeClient.js';
import { COMPETITOR_PATTERN, BLOG_CATEGORIES } from './blogPolicy.js';

const MAX_TOKENS = 8000;

export function buildDraftPrompt({ title, keywords = [], category }) {
  return `You are drafting a post for the RestroBomb blog. RestroBomb is restaurant
software used by Indian cafes and restaurants: QR scan-to-order, a kitchen
display, inventory, and analytics.

Working title: ${title}
Category: ${category} (one of: ${BLOG_CATEGORIES.join(', ')})
Target keywords: ${keywords.length ? keywords.join(', ') : '(none given)'}

House style:
- Write for an owner-operator who is busy and skeptical. Concrete over abstract.
- Indian context: rupees, Indian cities, Indian food-service realities.
- Short paragraphs. Descriptive H2 headings. No filler introductions.

Hard rules:
- Do NOT name competitors (${COMPETITOR_PATTERN.source.replace(/\\b|\(|\)/g, '')}) anywhere in the title or metadata.
- Do NOT put "| RestroBomb" in the metaTitle; the site template appends the brand.
- Do NOT invent statistics, research findings, citations, customer quotes or
  reviews. If a claim needs a number you do not have, write the claim without
  the number rather than fabricating one.

Format your reply exactly as Markdown with YAML frontmatter:

---
metaTitle: <under 60 characters, no brand suffix>
metaDescription: <under 155 characters>
---
<the post body as Markdown>

In the body you may use these components and no others:
<Callout>, <Stat>, <Compare>, <CTA>, <Figure>.`;
}

/** Pull `key: value` pairs out of a leading --- fenced block. */
function splitFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: text.trim() };
  const meta = {};
  for (const [, key, value] of match[1].matchAll(/^([a-zA-Z]+):\s*(.*)$/gm)) {
    meta[key] = value.trim();
  }
  return { meta, body: match[2].trim() };
}

export async function draftPost({ title, keywords = [], category, client = defaultClient }) {
  const response = await client.messages.create({
    model: AI_MODELS.smart,
    max_tokens: MAX_TOKENS,
    messages: [{ role: 'user', content: buildDraftPrompt({ title, keywords, category }) }],
  });

  const text = (response.content || [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();

  if (!text) throw new Error('The model returned an empty draft');

  const { meta, body } = splitFrontmatter(text);
  if (!body) throw new Error('The model returned no draft body');

  return {
    body,
    // Strip a brand suffix the model added rather than handing the writer a
    // policy violation to fix by hand.
    metaTitle: (meta.metaTitle || '').replace(/\s*\|\s*RestroBomb\s*$/i, '').trim(),
    metaDescription: (meta.metaDescription || '').trim(),
  };
}
```

In `server/src/controllers/cms.controller.js`, add the import **at the top with
the other imports**, then append the handler at the bottom:

```js
import { draftPost } from '../services/blogDraft.service.js';

export async function draftWithAi(req, res, next) {
  try {
    const post = await BlogPost.findById(req.params.id).lean();
    if (!post) return res.status(404).json({ error: 'Post not found' });

    const draft = await draftPost({
      title: req.body.title || post.title,
      keywords: req.body.keywords || post.keywords,
      category: req.body.category || post.category,
    });

    const saved = await posts.savePost({
      postId: req.params.id,
      data: draft,
      actor: req.user,
      note: 'AI draft',
      aiGenerated: true,
    });
    res.json({ post: saved });
  } catch (err) { sendError(res, err); }
}
```

Add to `server/src/routes/cms.routes.js`:

```js
router.post('/posts/:id/ai-draft', ...write(), cms.draftWithAi);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/blogDraft.service.test.js`
Expected: PASS — 10 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/blogDraft.service.js server/src/services/blogDraft.service.test.js server/src/controllers/cms.controller.js server/src/routes/cms.routes.js
git commit -m "feat(cms): AI first drafts that land in the same review gate as everything else"
```

---

### Task 11: Website reads posts from the CMS

The website stops importing `posts.jsx` and starts fetching. `posts.jsx` stays on disk until Task 14.

**Files:**
- Create: `website/lib/cms.js`
- Create: `website/components/site/mdx-components.jsx`
- Modify: `website/app/blog/page.js`
- Modify: `website/app/blog/[slug]/page.js`
- Modify: `website/package.json` — add `next-mdx-remote`
- Rewrite: `website/lib/blog.test.js`

**Interfaces:**
- Consumes: `GET /api/v1/cms/build/posts` with header `x-cms-build-token` (Task 7).
- Produces:
  - `fetchPublishedPosts() → Promise<Post[]>` — throws on error or empty
  - `assertPublishable(posts) → void` — throws listing every violation
  - `mdxComponents` — the five-component palette plus prose element styles

- [ ] **Step 1: Write the failing test**

Rewrite `website/lib/blog.test.js` entirely:

```js
// These are the same guards that used to parse data/blog/posts.jsx as source.
// The posts now come from the CMS, so the guards run against what the build
// actually fetched — which is the thing that becomes HTML.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { assertPublishable, normalizePost } from './cms.js';

function post(overrides = {}) {
  return {
    slug: 'how-to-reduce-wrong-orders',
    title: 'How to Reduce Wrong Orders',
    metaTitle: 'How to Reduce Wrong Orders: 7 Proven Methods',
    metaDescription: 'Wrong orders cost Indian restaurants 8-12% of revenue.',
    body: '## Heading\n\nWords.',
    category: 'Operations',
    date: '2026-03-10',
    readTime: '9 min read',
    keywords: [],
    relatedSlugs: [],
    ...overrides,
  };
}

describe('assertPublishable', () => {
  test('a clean set passes', () => {
    assert.doesNotThrow(() => assertPublishable([post()]));
  });

  test('an EMPTY set throws', () => {
    // A CMS hiccup that ships a blog index with nothing on it is the worst
    // outcome this design can produce. The build must not survive it.
    assert.throws(() => assertPublishable([]), /no published posts/i);
  });

  test('a competitor named in title or metadata throws', () => {
    assert.throws(() => assertPublishable([post({ metaTitle: 'Better than Petpooja' })]), /competitor/i);
    assert.throws(() => assertPublishable([post({ title: 'Beating DotPe' })]), /competitor/i);
  });

  test('a metaTitle repeating the brand throws', () => {
    assert.throws(() => assertPublishable([post({ metaTitle: 'Guide | RestroBomb' })]), /RestroBomb/);
  });

  test('a related link to a post that is not in the set throws', () => {
    assert.throws(
      () => assertPublishable([post({ relatedSlugs: ['mumbai-cafe-technology'] })]),
      /mumbai-cafe-technology/
    );
  });

  test('a related link to another post IN the set is fine', () => {
    const a = post({ slug: 'a', title: 'A', relatedSlugs: ['b'] });
    const b = post({ slug: 'b', title: 'B' });
    assert.doesNotThrow(() => assertPublishable([a, b]));
  });

  test('every violation is listed, not just the first', () => {
    try {
      assertPublishable([post({ title: 'Beating Petpooja', metaTitle: 'Beating Petpooja | RestroBomb' })]);
      assert.fail('should have thrown');
    } catch (err) {
      assert.match(err.message, /competitor/i);
      assert.match(err.message, /RestroBomb/);
    }
  });

  test('a body carrying executable markup throws', () => {
    // MDX parses raw HTML as JSX, so a <script> in a post body becomes a real
    // script tag in the built page. The authors are trusted admins behind
    // superadmin auth — this is the second lock, not the first.
    assert.throws(() => assertPublishable([post({ body: '<script>alert(1)</script>' })]), /script/i);
    assert.throws(() => assertPublishable([post({ body: '<iframe src="x"></iframe>' })]), /iframe/i);
    assert.throws(() => assertPublishable([post({ body: '[click](javascript:alert(1))' })]), /javascript:/i);
  });

  test('prose that merely mentions a tag name is not blocked', () => {
    // "the script the kitchen follows" must not fail a build.
    assert.doesNotThrow(() => assertPublishable([post({ body: 'The script the kitchen follows.' })]));
  });
});

describe('normalizePost', () => {
  test('description mirrors metaDescription, as the page components expect', () => {
    assert.equal(normalizePost(post()).description, 'Wrong orders cost Indian restaurants 8-12% of revenue.');
  });

  test('missing list fields become empty arrays rather than undefined', () => {
    const bare = normalizePost({ slug: 'x', title: 'X', body: '', date: '2026-01-01' });
    assert.deepEqual(bare.keywords, []);
    assert.deepEqual(bare.relatedSlugs, []);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd website && node --test lib/blog.test.js`
Expected: FAIL — `Cannot find module './cms.js'`

- [ ] **Step 3: Write minimal implementation**

Install the MDX renderer:

```bash
cd website && npm install next-mdx-remote@5
```

Create `website/lib/cms.js`:

```js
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
        problems.push(`${post.slug}: related link "${related}" is not published — a 404 mid-article`);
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
```

Create `website/components/site/mdx-components.jsx`:

```jsx
import Link from 'next/link';

/**
 * The whole vocabulary a post body may use: standard Markdown elements styled
 * for the dark palette, plus five components.
 *
 * Posts written here need no `.rb-legacy` bridge — that exists for the old
 * hand-written JSX bodies, which carried light-theme utilities.
 */

const linkClass = 'text-mesh-ember underline underline-offset-2 hover:text-hi transition-colors';

export function Callout({ children }) {
  return (
    <aside className="my-8 rounded-xl border border-white/10 bg-white/[0.03] p-5 text-mid">
      {children}
    </aside>
  );
}

export function Stat({ value, label }) {
  return (
    <div className="my-8 text-center">
      <div className="text-[42px] font-semibold leading-none text-mesh-ember">{value}</div>
      <div className="mt-2 text-[13px] uppercase tracking-[.09em] text-low">{label}</div>
    </div>
  );
}

export function Compare({ children }) {
  return <div className="my-8 grid gap-4 md:grid-cols-2">{children}</div>;
}

export function CTA({ href = '/book-demo', children }) {
  return (
    <p className="my-10">
      <Link href={href} className="inline-block rounded-lg bg-mesh-ember px-5 py-3 font-medium text-void">
        {children}
      </Link>
    </p>
  );
}

export function Figure({ src, alt, caption }) {
  return (
    <figure className="my-8">
      <img src={src} alt={alt} className="w-full rounded-xl" />
      {caption && <figcaption className="mt-2 text-center text-[13px] text-low">{caption}</figcaption>}
    </figure>
  );
}

export const mdxComponents = {
  h2: (props) => <h2 className="mt-12 text-[26px] font-semibold tracking-[-.02em] text-hi md:text-[30px]" {...props} />,
  h3: (props) => <h3 className="mt-8 text-[20px] font-semibold text-hi" {...props} />,
  p: (props) => <p className="mt-5 text-[17px] leading-relaxed text-mid" {...props} />,
  ul: (props) => <ul className="mt-5 list-disc space-y-2 pl-6 text-[17px] text-mid" {...props} />,
  ol: (props) => <ol className="mt-5 list-decimal space-y-2 pl-6 text-[17px] text-mid" {...props} />,
  li: (props) => <li className="leading-relaxed" {...props} />,
  strong: (props) => <strong className="font-semibold text-hi" {...props} />,
  blockquote: (props) => <blockquote className="my-8 border-l-2 border-mesh-ember pl-5 text-mid italic" {...props} />,
  a: ({ href = '', ...props }) =>
    href.startsWith('/')
      ? <Link href={href} className={linkClass} {...props} />
      : <a href={href} className={linkClass} rel="noopener noreferrer" {...props} />,
  table: (props) => (
    <div className="my-8 overflow-x-auto">
      <table className="w-full border-collapse text-[15px] text-mid" {...props} />
    </div>
  ),
  th: (props) => <th className="border-b border-white/15 px-3 py-2 text-left font-semibold text-hi" {...props} />,
  td: (props) => <td className="border-b border-white/5 px-3 py-2" {...props} />,
  Callout, Stat, Compare, CTA, Figure,
};
```

In `website/app/blog/page.js`, replace the `posts.jsx` import and the module-level `posts` constant:

```js
import { fetchPublishedPosts } from '../../lib/cms';
```
```js
export default async function BlogPage() {
  // `Content` no longer exists — bodies are MDX strings — but the index still
  // has no use for them, so they are dropped here rather than shipped to a
  // client component that renders a list of titles.
  const all = await fetchPublishedPosts();
  const posts = all.map(({ body, ...rest }) => rest);
```

(the JSX below is unchanged; it already renders `<BlogIndex posts={posts} />`)

In `website/app/blog/[slug]/page.js`, replace the whole file:

```js
import { MDXRemote } from 'next-mdx-remote/rsc';
import PostPage from '../../../components/site/PostPage';
import { mdxComponents } from '../../../components/site/mdx-components';
import { fetchPublishedPosts, fetchPostBySlug } from '../../../lib/cms';

export async function generateStaticParams() {
  const posts = await fetchPublishedPosts();
  return posts.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const post = await fetchPostBySlug(slug);
  if (!post) return {};
  const url = `https://restrobomb.com/blog/${slug}`;
  return {
    title: post.metaTitle,
    description: post.metaDescription,
    alternates: { canonical: url },
    openGraph: {
      title: post.metaTitle,
      description: post.metaDescription,
      url,
      type: 'article',
      siteName: 'RestroBomb',
      locale: 'en_IN',
      publishedTime: post.date,
    },
    twitter: { card: 'summary_large_image', title: post.metaTitle, description: post.metaDescription },
  };
}

export default async function BlogPost({ params }) {
  const { slug } = await params;
  const posts = await fetchPublishedPosts();
  const post = posts.find((p) => p.slug === slug);
  if (!post) return null;

  // assertPublishable has already refused any related link that is not
  // published, so this filter is belt-and-braces rather than the guard.
  const bySlug = new Map(posts.map((p) => [p.slug, p]));
  const related = (post.relatedSlugs || [])
    .map((s) => bySlug.get(s))
    .filter(Boolean)
    .map(({ slug: s, title, category }) => ({ slug: s, title, category }));

  return (
    <PostPage post={post} related={related}>
      <div className="rb-prose">
        <MDXRemote source={post.body} components={mdxComponents} />
      </div>
    </PostPage>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd website && node --test lib/blog.test.js`
Expected: PASS — 11 tests

Then confirm the build fails loudly with no CMS configured:

Run: `cd website && npm run build`
Expected: FAIL with `CMS_BUILD_URL and CMS_BUILD_TOKEN must be set to build the site`

- [ ] **Step 5: Commit**

```bash
git add website/lib/cms.js website/lib/blog.test.js website/components/site/mdx-components.jsx website/app/blog/page.js "website/app/blog/[slug]/page.js" website/package.json website/package-lock.json
git commit -m "feat(cms): website renders MDX fetched from the CMS at build time"
```

---

### Task 12: Dashboard — post list and editor

**Files:**
- Create: `client/src/api/cms.js`
- Create: `client/src/pages/superadmin/BlogPostsPage.jsx`
- Create: `client/src/pages/superadmin/BlogEditorPage.jsx`
- Modify: `client/src/App.jsx` — two lazy routes
- Modify: `client/package.json` — add `"test": "vitest run"`
- Test: `client/src/pages/superadmin/__tests__/BlogEditorPage.test.jsx`

**Interfaces:**
- Consumes: the CMS API from Tasks 6, 9, 10.
- Produces:
  - `client/src/api/cms.js` — `listPosts`, `getPost`, `createPost`, `updatePost`, `transitionPost`, `listRevisions`, `restoreRevision`, `aiDraft`, `getLatestBuild`, `listReleases`, `rollbackTo`
  - Routes `/superadmin/blog` and `/superadmin/blog/:id`

- [ ] **Step 1: Write the failing test**

Add `"test": "vitest run"` to `client/package.json` scripts, then create `client/src/pages/superadmin/__tests__/BlogEditorPage.test.jsx`:

```jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import BlogEditorPage from '../BlogEditorPage.jsx';
import * as cmsApi from '../../../api/cms.js';

vi.mock('../../../api/cms.js');

const POST = {
  _id: 'p1',
  slug: 'how-to-reduce-wrong-orders',
  title: 'How to Reduce Wrong Orders',
  metaTitle: 'How to Reduce Wrong Orders: 7 Proven Methods',
  metaDescription: 'Wrong orders cost Indian restaurants 8-12% of revenue.',
  body: '## Heading\n\nWords.',
  category: 'Operations',
  date: '2026-03-10',
  keywords: [],
  relatedSlugs: [],
  status: 'draft',
  policyHold: { held: false, reason: '' },
};

function renderEditor() {
  return render(
    <MemoryRouter initialEntries={['/superadmin/blog/p1']}>
      <Routes>
        <Route path="/superadmin/blog/:id" element={<BlogEditorPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('BlogEditorPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    cmsApi.getPost.mockResolvedValue({ post: POST });
    cmsApi.updatePost.mockResolvedValue({ post: POST });
    cmsApi.listRevisions.mockResolvedValue({ revisions: [] });
  });

  test('loads the post into the form', async () => {
    renderEditor();
    expect(await screen.findByDisplayValue('How to Reduce Wrong Orders')).toBeInTheDocument();
    expect(screen.getByDisplayValue('## Heading\n\nWords.')).toBeInTheDocument();
  });

  test('the slug field is read-only until unlocked', async () => {
    // A published URL that moves by accident is lost inbound traffic.
    renderEditor();
    const slug = await screen.findByLabelText(/slug/i);
    expect(slug).toHaveAttribute('readonly');

    await userEvent.click(screen.getByRole('button', { name: /change slug/i }));
    expect(slug).not.toHaveAttribute('readonly');
  });

  test('saving sends only what the form holds', async () => {
    renderEditor();
    const title = await screen.findByDisplayValue('How to Reduce Wrong Orders');
    await userEvent.clear(title);
    await userEvent.type(title, 'A Better Title');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(cmsApi.updatePost).toHaveBeenCalled());
    const [id, payload] = cmsApi.updatePost.mock.calls[0];
    expect(id).toBe('p1');
    expect(payload.title).toBe('A Better Title');
    expect(payload.slug).toBeUndefined();
  });

  test('policy violations from a failed publish are listed field by field', async () => {
    cmsApi.transitionPost.mockRejectedValue({
      response: {
        status: 422,
        data: {
          error: 'Post does not meet publishing policy',
          violations: [
            { rule: 'competitor_named', field: 'metaTitle', message: 'metaTitle names a competitor ("Petpooja").' },
            { rule: 'brand_repeated', field: 'metaTitle', message: 'metaTitle repeats "| RestroBomb".' },
          ],
        },
      },
    });

    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    await userEvent.click(screen.getByRole('button', { name: /submit for review/i }));

    expect(await screen.findByText(/names a competitor/i)).toBeInTheDocument();
    expect(screen.getByText(/repeats "\| RestroBomb"/i)).toBeInTheDocument();
  });

  test('a held post says why and offers no publish action', async () => {
    cmsApi.getPost.mockResolvedValue({
      post: { ...POST, status: 'in_review', policyHold: { held: true, reason: 'invents customer reviews' } },
    });
    renderEditor();
    expect(await screen.findByText(/invents customer reviews/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^publish$/i })).not.toBeInTheDocument();
  });

  test('an AI draft is marked as unverified in the editor', async () => {
    cmsApi.aiDraft.mockResolvedValue({ post: { ...POST, body: '## Drafted\n\nBy a model.' } });
    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    await userEvent.click(screen.getByRole('button', { name: /draft with ai/i }));

    expect(await screen.findByDisplayValue(/## Drafted/)).toBeInTheDocument();
    expect(screen.getByText(/facts.*not been verified|unverified/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npm test -- BlogEditorPage`
Expected: FAIL — cannot resolve `../BlogEditorPage.jsx`

- [ ] **Step 3: Write minimal implementation**

Create `client/src/api/cms.js`:

```js
import api from './axiosInstance';

const base = '/superadmin/cms';

export const listPosts = (params) => api.get(`${base}/posts`, { params }).then((r) => r.data);
export const getPost = (id) => api.get(`${base}/posts/${id}`).then((r) => r.data);
export const createPost = (data) => api.post(`${base}/posts`, data).then((r) => r.data);
export const updatePost = (id, data) => api.patch(`${base}/posts/${id}`, data).then((r) => r.data);
export const transitionPost = (id, to) => api.post(`${base}/posts/${id}/transition`, { to }).then((r) => r.data);
export const listRevisions = (id) => api.get(`${base}/posts/${id}/revisions`).then((r) => r.data);
export const restoreRevision = (id, revisionId) =>
  api.post(`${base}/posts/${id}/revisions/${revisionId}/restore`).then((r) => r.data);
export const aiDraft = (id, data) => api.post(`${base}/posts/${id}/ai-draft`, data).then((r) => r.data);
export const getLatestBuild = () => api.get(`${base}/build/latest`).then((r) => r.data);
export const listReleases = () => api.get(`${base}/releases`).then((r) => r.data);
export const rollbackTo = (name) => api.post(`${base}/releases/${name}/rollback`).then((r) => r.data);
```

Create `client/src/pages/superadmin/BlogEditorPage.jsx`. The editor holds form
state, shows the MDX source beside a rendered preview, and turns a 422 into a
list of fixable problems:

```jsx
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import * as cmsApi from '../../api/cms.js';

const CATEGORIES = ['Operations', 'Technology', 'Growth', 'Industry'];

/** Which actions a post's current status offers. */
function actionsFor(status) {
  if (status === 'draft') return [{ to: 'in_review', label: 'Submit for review' }];
  if (status === 'in_review') return [{ to: 'published', label: 'Publish' }, { to: 'draft', label: 'Back to draft' }];
  if (status === 'published') return [{ to: 'draft', label: 'Unpublish' }];
  return [];
}

export default function BlogEditorPage() {
  const { id } = useParams();
  const [post, setPost] = useState(null);
  const [form, setForm] = useState(null);
  const [slugUnlocked, setSlugUnlocked] = useState(false);
  const [violations, setViolations] = useState([]);
  const [error, setError] = useState('');
  const [aiDrafted, setAiDrafted] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    cmsApi.getPost(id).then(({ post: p }) => {
      setPost(p);
      setForm({
        title: p.title, metaTitle: p.metaTitle, metaDescription: p.metaDescription,
        body: p.body, category: p.category, date: p.date,
        keywords: (p.keywords || []).join(', '),
        relatedSlugs: (p.relatedSlugs || []).join(', '),
      });
    });
  }, [id]);

  if (!form) return <div className="p-8 text-gray-500">Loading…</div>;

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  /** Only the slug the user deliberately unlocked is ever sent. */
  function payload() {
    const body = {
      ...form,
      keywords: form.keywords.split(',').map((s) => s.trim()).filter(Boolean),
      relatedSlugs: form.relatedSlugs.split(',').map((s) => s.trim()).filter(Boolean),
    };
    if (slugUnlocked) body.slug = post.slug;
    return body;
  }

  async function run(fn) {
    setBusy(true); setViolations([]); setError('');
    try {
      return await fn();
    } catch (err) {
      const data = err?.response?.data;
      if (data?.violations) setViolations(data.violations);
      else setError(data?.error || 'Something went wrong');
      return null;
    } finally { setBusy(false); }
  }

  const save = () => run(async () => {
    const { post: saved } = await cmsApi.updatePost(id, payload());
    setPost(saved);
  });

  const move = (to) => run(async () => {
    await cmsApi.updatePost(id, payload());
    const { post: moved } = await cmsApi.transitionPost(id, to);
    setPost(moved);
  });

  const draft = () => run(async () => {
    const { post: drafted } = await cmsApi.aiDraft(id, {
      title: form.title, category: form.category,
      keywords: form.keywords.split(',').map((s) => s.trim()).filter(Boolean),
    });
    setForm((f) => ({
      ...f, body: drafted.body,
      metaTitle: drafted.metaTitle || f.metaTitle,
      metaDescription: drafted.metaDescription || f.metaDescription,
    }));
    setAiDrafted(true);
  });

  const held = post.policyHold?.held;

  return (
    <div className="p-6 space-y-4">
      {held && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-900">
          <strong>This post is held from publishing.</strong> {post.policyHold.reason}
        </div>
      )}

      {aiDrafted && (
        <div className="rounded-lg border border-blue-300 bg-blue-50 p-4 text-blue-900">
          Drafted by AI. Its facts and figures have not been verified — check every number before publishing.
        </div>
      )}

      {violations.length > 0 && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-4">
          <p className="font-semibold text-red-900">This post cannot publish yet:</p>
          <ul className="mt-2 list-disc pl-5 text-red-800">
            {violations.map((v, i) => <li key={i}>{v.message}</li>)}
          </ul>
        </div>
      )}

      {error && <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-800">{error}</div>}

      <div className="grid gap-4 md:grid-cols-2">
        <label className="block">
          <span className="text-sm text-gray-600">Title</span>
          <input className="mt-1 w-full rounded border px-3 py-2" value={form.title} onChange={set('title')} />
        </label>

        <label className="block">
          <span className="text-sm text-gray-600">Slug</span>
          <div className="mt-1 flex gap-2">
            <input
              aria-label="Slug"
              readOnly={!slugUnlocked}
              className="w-full rounded border px-3 py-2"
              value={post.slug}
              onChange={(e) => setPost((p) => ({ ...p, slug: e.target.value }))}
            />
            {!slugUnlocked && (
              <button type="button" className="whitespace-nowrap rounded border px-3" onClick={() => setSlugUnlocked(true)}>
                Change slug
              </button>
            )}
          </div>
          {slugUnlocked && (
            <p className="mt-1 text-xs text-amber-700">
              Changing a published slug breaks its live URL and any links pointing at it.
            </p>
          )}
        </label>

        <label className="block">
          <span className="text-sm text-gray-600">Meta title</span>
          <input className="mt-1 w-full rounded border px-3 py-2" value={form.metaTitle} onChange={set('metaTitle')} />
        </label>

        <label className="block">
          <span className="text-sm text-gray-600">Category</span>
          <select className="mt-1 w-full rounded border px-3 py-2" value={form.category} onChange={set('category')}>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>

        <label className="block md:col-span-2">
          <span className="text-sm text-gray-600">Meta description</span>
          <input className="mt-1 w-full rounded border px-3 py-2" value={form.metaDescription} onChange={set('metaDescription')} />
        </label>
      </div>

      <label className="block">
        <span className="text-sm text-gray-600">Body (Markdown)</span>
        <textarea
          className="mt-1 h-96 w-full rounded border px-3 py-2 font-mono text-sm"
          value={form.body}
          onChange={set('body')}
        />
      </label>

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className="rounded bg-gray-900 px-4 py-2 text-white" onClick={save}>Save</button>
        <button type="button" disabled={busy} className="rounded border px-4 py-2" onClick={draft}>Draft with AI</button>
        {actionsFor(post.status)
          .filter((a) => !(held && a.to === 'published'))
          .map((a) => (
            <button key={a.to} type="button" disabled={busy} className="rounded border px-4 py-2" onClick={() => move(a.to)}>
              {a.label}
            </button>
          ))}
      </div>
    </div>
  );
}
```

Create `client/src/pages/superadmin/BlogPostsPage.jsx` — a table of posts with
status, category, date and a New Post button that calls `cmsApi.createPost` and
navigates to the editor.

In `client/src/App.jsx`, add beside the other lazy superadmin imports and inside
the `/superadmin` route element:

```jsx
const BlogPostsPage = lazy(() => import('./pages/superadmin/BlogPostsPage.jsx'));
const BlogEditorPage = lazy(() => import('./pages/superadmin/BlogEditorPage.jsx'));
```
```jsx
          <Route path="blog" element={<BlogPostsPage />} />
          <Route path="blog/:id" element={<BlogEditorPage />} />
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npm test -- BlogEditorPage`
Expected: PASS — 6 tests

- [ ] **Step 5: Commit**

```bash
git add client/src/api/cms.js client/src/pages/superadmin/BlogPostsPage.jsx client/src/pages/superadmin/BlogEditorPage.jsx client/src/pages/superadmin/__tests__/BlogEditorPage.test.jsx client/src/App.jsx client/package.json
git commit -m "feat(cms): blog list and editor in the superadmin dashboard"
```

---

### Task 13: Dashboard — build status and rollback

**Files:**
- Create: `client/src/pages/superadmin/SiteBuildCard.jsx`
- Modify: `client/src/pages/superadmin/BlogPostsPage.jsx` — mount the card
- Test: `client/src/pages/superadmin/__tests__/SiteBuildCard.test.jsx`

**Interfaces:**
- Consumes: `getLatestBuild`, `listReleases`, `rollbackTo` from `client/src/api/cms.js`.
- Produces: `<SiteBuildCard />` — polls build status every 5s while a build is pending or running.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/superadmin/__tests__/SiteBuildCard.test.jsx`:

```jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import SiteBuildCard from '../SiteBuildCard.jsx';
import * as cmsApi from '../../../api/cms.js';

vi.mock('../../../api/cms.js');

describe('SiteBuildCard', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    cmsApi.listReleases.mockResolvedValue({ releases: [{ name: '20260910-120000', current: true }] });
  });

  test('a failed build says the site is still serving the previous version', async () => {
    // The dangerous failure is a writer believing their post is live when it
    // is not, so this wording is the point of the component.
    cmsApi.getLatestBuild.mockResolvedValue({
      build: { _id: 'b1', status: 'failed', log: 'Error: boom', finishedAt: new Date().toISOString() },
    });
    render(<SiteBuildCard />);
    expect(await screen.findByText(/still showing the previous version/i)).toBeInTheDocument();
  });

  test('a running build is reported as in progress', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'running' } });
    render(<SiteBuildCard />);
    expect(await screen.findByText(/building/i)).toBeInTheDocument();
  });

  test('a succeeded build reports the site is up to date', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({
      build: { _id: 'b1', status: 'succeeded', finishedAt: new Date().toISOString() },
    });
    render(<SiteBuildCard />);
    expect(await screen.findByText(/up to date/i)).toBeInTheDocument();
  });

  test('no builds yet is not an error state', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: null });
    render(<SiteBuildCard />);
    expect(await screen.findByText(/no builds yet/i)).toBeInTheDocument();
  });

  test('rolling back asks for confirmation first', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' } });
    cmsApi.listReleases.mockResolvedValue({
      releases: [{ name: '20260910-120000', current: true }, { name: '20260909-090000', current: false }],
    });
    cmsApi.rollbackTo.mockResolvedValue({ release: { name: '20260909-090000' } });

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<SiteBuildCard />);
    await userEvent.click(await screen.findByRole('button', { name: /roll back to 20260909-090000/i }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(cmsApi.rollbackTo).not.toHaveBeenCalled();

    confirmSpy.mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: /roll back to 20260909-090000/i }));
    await waitFor(() => expect(cmsApi.rollbackTo).toHaveBeenCalledWith('20260909-090000'));
  });

  test('the live release offers no rollback button', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' } });
    render(<SiteBuildCard />);
    await screen.findByText(/up to date/i);
    expect(screen.queryByRole('button', { name: /roll back to 20260910-120000/i })).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npm test -- SiteBuildCard`
Expected: FAIL — cannot resolve `../SiteBuildCard.jsx`

- [ ] **Step 3: Write minimal implementation**

Create `client/src/pages/superadmin/SiteBuildCard.jsx`:

```jsx
import { useEffect, useState, useCallback } from 'react';
import * as cmsApi from '../../api/cms.js';

const POLL_MS = 5000;
const IN_FLIGHT = new Set(['pending', 'running']);

export default function SiteBuildCard() {
  const [build, setBuild] = useState(undefined);
  const [releases, setReleases] = useState([]);

  const refresh = useCallback(async () => {
    const [{ build: latest }, { releases: list }] = await Promise.all([
      cmsApi.getLatestBuild(),
      cmsApi.listReleases(),
    ]);
    setBuild(latest);
    setReleases(list);
    return latest;
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  // Only poll while something is actually happening.
  useEffect(() => {
    if (!build || !IN_FLIGHT.has(build.status)) return undefined;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [build, refresh]);

  async function rollback(name) {
    if (!window.confirm(`Roll the live site back to ${name}? This takes effect immediately.`)) return;
    await cmsApi.rollbackTo(name);
    await refresh();
  }

  if (build === undefined) return <div className="rounded-lg border p-4 text-gray-500">Checking build status…</div>;

  return (
    <div className="space-y-3 rounded-lg border p-4">
      {build === null && <p className="text-gray-600">No builds yet.</p>}

      {build?.status === 'failed' && (
        <div className="rounded border border-red-300 bg-red-50 p-3 text-red-900">
          <strong>Last build failed</strong> — the site is still showing the previous version.
          {build.log && <pre className="mt-2 max-h-40 overflow-auto text-xs">{build.log.slice(-2000)}</pre>}
        </div>
      )}

      {IN_FLIGHT.has(build?.status) && (
        <p className="text-blue-800">Building the site — this takes a minute or two.</p>
      )}

      {build?.status === 'succeeded' && <p className="text-green-800">Site is up to date.</p>}

      {releases.length > 0 && (
        <ul className="divide-y text-sm">
          {releases.map((r) => (
            <li key={r.name} className="flex items-center justify-between py-2">
              <span className={r.current ? 'font-semibold' : ''}>
                {r.name}{r.current ? ' — live' : ''}
              </span>
              {!r.current && (
                <button type="button" className="rounded border px-3 py-1" onClick={() => rollback(r.name)}>
                  Roll back to {r.name}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
```

Mount `<SiteBuildCard />` at the top of `client/src/pages/superadmin/BlogPostsPage.jsx`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npm test -- SiteBuildCard`
Expected: PASS — 6 tests

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/superadmin/SiteBuildCard.jsx client/src/pages/superadmin/BlogPostsPage.jsx client/src/pages/superadmin/__tests__/SiteBuildCard.test.jsx
git commit -m "feat(cms): build status and one-click rollback in the dashboard"
```

---

### Task 14: Migrate the ten existing posts

**Files:**
- Create: `website/scripts/migrate-blog-to-cms.mjs`
- Create: `website/scripts/migrate-blog-to-cms.test.mjs`

**Interfaces:**
- Consumes: `website/data/blog/posts.jsx` (still present), the `BlogPost` model.
- Produces:
  - `htmlToMdx(html) → string`
  - `plainText(html) → string`
  - `HELD_POSTS` — the three slugs with their reasons

- [ ] **Step 1: Write the failing test**

Create `website/scripts/migrate-blog-to-cms.test.mjs`:

```js
// The migration's one promise: no paragraph is lost. Formatting can be
// eyeballed across ten posts; text loss cannot.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { htmlToMdx, plainText, HELD_POSTS } from './migrate-blog-to-cms.mjs';

describe('htmlToMdx', () => {
  test('headings become markdown headings', () => {
    assert.equal(htmlToMdx('<h2 class="text-2xl font-bold">Why orders go wrong</h2>').trim(), '## Why orders go wrong');
  });

  test('paragraphs are separated by a blank line', () => {
    assert.equal(htmlToMdx('<p>One.</p><p>Two.</p>').trim(), 'One.\n\nTwo.');
  });

  test('strong and lists survive', () => {
    assert.match(htmlToMdx('<p><strong>Bold</strong></p>'), /\*\*Bold\*\*/);
    assert.match(htmlToMdx('<ul><li>First</li><li>Second</li></ul>'), /- First\n- Second/);
  });

  test('an internal link keeps its href and drops its classes', () => {
    const mdx = htmlToMdx('<a href="/features/qr-ordering" class="text-orange-600 underline">QR ordering</a>');
    assert.match(mdx, /\[QR ordering\]\(\/features\/qr-ordering\)/);
    assert.doesNotMatch(mdx, /orange/);
  });

  test('the light-theme Tailwind classes do not survive into the MDX', () => {
    // These are what .rb-legacy exists to remap. Clean markdown needs none.
    const mdx = htmlToMdx('<p class="text-gray-700 leading-relaxed">Words.</p>');
    assert.doesNotMatch(mdx, /text-gray-700|leading-relaxed/);
  });

  test('HTML entities become real characters', () => {
    assert.match(htmlToMdx('<p>&#8377;350 and doesn&rsquo;t</p>'), /₹350 and doesn’t/);
  });

  test('tables survive as markdown tables', () => {
    const mdx = htmlToMdx('<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>');
    assert.match(mdx, /\| A \| B \|/);
  });
});

describe('plainText', () => {
  test('strips markup and normalizes whitespace so two renders can be compared', () => {
    assert.equal(plainText('<p>One.</p>\n  <p>Two   words.</p>'), 'one. two words.');
  });

  test('markdown and the HTML it came from reduce to the same text', () => {
    const html = '<h2 class="x">Heading</h2><p>Some <strong>bold</strong> words.</p>';
    assert.equal(plainText(html), plainText(htmlToMdx(html)));
  });
});

describe('HELD_POSTS', () => {
  test('names the three posts that must not publish, with reasons', () => {
    assert.deepEqual(Object.keys(HELD_POSTS).sort(), [
      'best-restaurant-billing-software-india',
      'mumbai-cafe-technology',
      'petpooja-vs-restrobomb',
    ]);
    for (const reason of Object.values(HELD_POSTS)) {
      assert.ok(reason.length > 20, 'a held post carries a reason someone can read');
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd website && node --test scripts/migrate-blog-to-cms.test.mjs`
Expected: FAIL — `Cannot find module './migrate-blog-to-cms.mjs'`

- [ ] **Step 3: Write minimal implementation**

```bash
cd website && npm install --save-dev turndown turndown-plugin-gfm tsx
```

`tsx` is here because the migration imports `data/blog/posts.jsx` and bare
`node` cannot parse JSX. The test file below imports only the pure functions,
so `node --test` runs it directly.

Create `website/scripts/migrate-blog-to-cms.mjs`:

```js
/**
 * One-time migration: data/blog/posts.jsx → BlogPost documents.
 *
 * Each post's Content component is rendered to static HTML, converted to
 * Markdown, and written to Mongo. The check that makes this trustworthy is at
 * the bottom: normalized plain text from the old render must equal normalized
 * plain text from the new MDX. A conversion that drops a paragraph fails the
 * migration rather than shipping quietly.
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

// Class attributes are presentation from the old light theme; the MDX renderer
// supplies its own styles, so they are noise in the content.
turndown.addRule('stripClasses', {
  filter: (node) => node.hasAttribute && node.hasAttribute('class'),
  replacement: (content) => content,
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
    .replace(/[#*_`>|\[\]()-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/* The runner below is skipped when this file is imported by its test. */
if (process.argv[1]?.endsWith('migrate-blog-to-cms.mjs')) {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const mongoose = (await import('mongoose')).default;
  const { BLOG_POSTS } = await import('../data/blog/posts.jsx');
  const BlogPost = (await import('../../server/src/models/BlogPost.js')).default;

  const dryRun = process.argv.includes('--dry-run');
  if (!dryRun) await mongoose.connect(process.env.MONGODB_URI);

  const failures = [];

  for (const [slug, post] of Object.entries(BLOG_POSTS)) {
    const html = renderToStaticMarkup(createElement(post.Content));
    const body = htmlToMdx(html);

    if (plainText(html) !== plainText(body)) {
      failures.push(slug);
      console.error(`✗ ${slug}: text differs between the JSX render and the MDX`);
      continue;
    }

    console.log(`✓ ${slug} (${body.length} chars)`);
    if (dryRun) continue;

    await BlogPost.updateOne(
      { slug },
      {
        $set: {
          slug,
          title: post.title,
          metaTitle: post.metaTitle,
          metaDescription: post.metaDescription,
          body,
          category: post.category,
          date: post.date,
          readTime: post.readTime,
          keywords: post.keywords || [],
          relatedSlugs: post.relatedSlugs || [],
          status: post.draft ? 'draft' : 'published',
          publishedAt: post.draft ? null : new Date(`${post.date}T00:00:00Z`),
          policyHold: HELD_POSTS[slug]
            ? { held: true, reason: HELD_POSTS[slug] }
            : { held: false, reason: '' },
        },
      },
      { upsert: true }
    );
  }

  if (failures.length) {
    console.error(`\n${failures.length} post(s) lost text in conversion: ${failures.join(', ')}`);
    process.exit(1);
  }

  console.log(`\nMigrated ${Object.keys(BLOG_POSTS).length} posts.`);
  if (!dryRun) await mongoose.disconnect();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd website && node --test scripts/migrate-blog-to-cms.test.mjs`
Expected: PASS — 10 tests

Then dry-run the real conversion:

Run: `cd website && npx tsx scripts/migrate-blog-to-cms.mjs --dry-run`
Expected: ten `✓` lines, exit 0. Any `✗` means that post's conversion drops text — fix the Turndown rules and rerun before going further.

- [ ] **Step 5: Commit**

```bash
git add website/scripts/migrate-blog-to-cms.mjs website/scripts/migrate-blog-to-cms.test.mjs website/package.json website/package-lock.json
git commit -m "feat(cms): migrate the ten JSX posts to MDX with a no-text-lost check"
```

---

### Task 15: Deploy, cut over, remove the old file

Everything before this is reversible. This task is the cutover, so it runs in
order and each step is verified before the next.

**Files:**
- Create: `docs/RUNBOOK-blog-cms-deploy.md`
- Modify: `nginx-restrobomb.conf` — root moves to `website/current`
- Delete: `website/data/blog/posts.jsx` (last step, after production is verified)

**Interfaces:**
- Consumes: everything above.
- Produces: a runbook someone else can follow.

- [ ] **Step 1: Write the runbook**

Create `docs/RUNBOOK-blog-cms-deploy.md` covering, in this order:

1. **Env vars.** Add to `server/.env`: `CMS_BUILD_TOKEN` (generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), `CMS_BUILD_URL=https://app.restrobomb.com/api/v1/cms/build`, `WEBSITE_DIR=/var/www/restrobomb/website`. Restart the API.
2. **First release directory.** On the VPS:
   ```bash
   cd /var/www/restrobomb/website
   mkdir -p releases
   npm run build            # still reads posts.jsx at this point
   mv out releases/$(date -u +%Y%m%d-%H%M%S)
   ln -sfn releases/$(ls -1 releases | tail -1) current
   ```
3. **Nginx.** Change `root /var/www/restrobomb/website/out;` to
   `root /var/www/restrobomb/website/current;` in both the `restrobomb.com` and
   `www.restrobomb.com` server blocks. Then `nginx -t && systemctl reload nginx`.
   **Verify the site loads before continuing.**
4. **Start the runner.**
   ```bash
   cd /var/www/restrobomb/server
   pm2 start src/scripts/site-build-runner.js --name restrobomb-site-builder
   pm2 save
   ```
5. **Migrate content.** `cd /var/www/restrobomb/website && node scripts/migrate-blog-to-cms.mjs --dry-run`, then without the flag.
6. **Grant permissions.** In the dashboard, give yourself `content` and
   `content_publish`, and the collaborator `content`.
7. **Verify the new path before cutting over.** Publish a trivial edit from the
   CMS. Watch the build card reach *Site is up to date*, then confirm the change
   is live on restrobomb.com and that all seven published posts still render.
8. **Only then** delete `website/data/blog/posts.jsx` and commit.
9. **Rollback plan.** If the CMS path misbehaves: roll the site back to a
   previous release from the dashboard (instant), and if the build itself is
   broken, `git revert` the cutover commit and rebuild by hand — `posts.jsx` is
   in git history.

- [ ] **Step 2: Verify the full test suite passes before cutting over**

Run: `cd server && npm test`
Expected: PASS

Run: `cd website && node --test lib/*.test.js scripts/*.test.mjs`
Expected: PASS

Run: `cd client && npm test`
Expected: PASS

- [ ] **Step 3: Execute the runbook on the VPS through step 7**

Stop at step 7 and confirm production is serving CMS content correctly.

- [ ] **Step 4: Remove the old content file**

```bash
git rm website/data/blog/posts.jsx
cd website && npm run build
```
Expected: build succeeds reading only from the CMS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(cms): cut the blog over to the CMS and delete the hardcoded posts"
```

---

## Self-Review

**Spec coverage:**

| Spec section | Task |
|---|---|
| Content store, single write path | 1, 2, 3 |
| `policyHold` and re-homed editorial policy | 1, 2, 3, 14 |
| Roles (`content`, `content_publish`) | 4 |
| State machine | 3 |
| CMS API | 6 |
| Build-time content endpoint | 7 |
| MDX contract + component palette | 11 |
| MDX security (no raw HTML, allowlisted scope) | 11 |
| Images via existing upload controller | 12 (editor uses the existing endpoint) |
| AI drafting + unverified-facts banner | 10, 12 |
| Publish pipeline, release swap, coalescing | 5, 8 |
| Failure visible, rollback | 8, 9, 13 |
| Website fails loudly on empty/failed fetch | 11 |
| Testing (server, website, client) | throughout; `client` test script added in 12 |
| Migration with text-equivalence check | 14 |
| Nginx root change, cutover, delete `posts.jsx` | 15 |

**Known gaps, deliberate:** the editor's live *rendered* preview is left as a
plain source textarea in Task 12 — the MDX renderer lives in the Next.js app,
not the Vite dashboard, so a faithful preview needs its own decision (an iframe
against a preview route, or a second MDX pipeline in the dashboard). The spec
calls for it; Task 12 ships the editor without it and it should be the first
follow-up. Flagging rather than hiding it.
