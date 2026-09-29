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
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    const republished = await svc.transition({ postId: post._id, to: 'published', actor: editor });
    assert.equal(republished.publishedAt.getTime(), firstStamp, 'publishedAt records first publication');
  });

  // Once a post has been public, its URL is too: links, shares and search
  // rankings point at it, and nothing redirects the old address. Until the
  // CMS can manage redirects, the slug is frozen from first publication on.
  describe('the URL of a post that has been published', () => {
    async function publishedPost() {
      const post = await svc.createPost({ data: goodData(), actor: writer });
      await svc.transition({ postId: post._id, to: 'in_review', actor: writer });
      return svc.transition({ postId: post._id, to: 'published', actor: editor });
    }

    test('cannot change while the post is live', async () => {
      const post = await publishedPost();
      await assert.rejects(
        svc.savePost({ postId: post._id, data: { slug: 'a-new-address' }, actor: editor }),
        (err) => err.status === 400 && /has been published/.test(err.message),
      );
      assert.equal((await BlogPost.findById(post._id)).slug, 'how-to-reduce-wrong-orders');
    });

    test('cannot change after it is unpublished either — the old address was public', async () => {
      const post = await publishedPost();
      await svc.transition({ postId: post._id, to: 'draft', actor: editor });
      await assert.rejects(
        svc.savePost({ postId: post._id, data: { slug: 'a-new-address' }, actor: editor }),
        (err) => err.status === 400,
      );
    });

    test('saving with the same slug still works', async () => {
      const post = await publishedPost();
      const saved = await svc.savePost({ postId: post._id, data: { slug: post.slug, title: 'New title' }, actor: editor });
      assert.equal(saved.title, 'New title');
    });

    test('a post that was never published can still change its slug', async () => {
      const post = await svc.createPost({ data: goodData(), actor: writer });
      const saved = await svc.savePost({ postId: post._id, data: { slug: 'a-better-address' }, actor: writer });
      assert.equal(saved.slug, 'a-better-address');
    });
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

  // Fix round 1 / Fix A: nothing reaches a live post without an editor. Both
  // write paths refuse a writer on a `published` post, and an editor may
  // still edit one — they are the approver.
  test('a writer cannot savePost on a published post: 403, post unchanged', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });

    await assert.rejects(
      () => svc.savePost({ postId: post._id, data: { title: 'Sneaked in' }, actor: writer }),
      (err) => {
        assert.equal(err.status, 403);
        return true;
      }
    );

    const unchanged = await BlogPost.findById(post._id);
    assert.equal(unchanged.title, 'How To Reduce Wrong Orders');
  });

  test('a writer cannot restoreRevision on a published post: 403, post unchanged', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.savePost({ postId: post._id, data: { title: 'A Later Draft Title' }, actor: editor });
    const revisions = await svc.listRevisions(post._id);
    const original = revisions[revisions.length - 1];

    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });

    await assert.rejects(
      () => svc.restoreRevision({ postId: post._id, revisionId: original._id, actor: writer }),
      (err) => {
        assert.equal(err.status, 403);
        return true;
      }
    );

    const unchanged = await BlogPost.findById(post._id);
    assert.equal(unchanged.title, 'A Later Draft Title');
  });

  test('an editor CAN savePost on a published post: they are the approver', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });

    const saved = await svc.savePost({ postId: post._id, data: { title: 'Editor Fixed A Typo' }, actor: editor });
    assert.equal(saved.title, 'Editor Fixed A Typo');
    assert.equal(saved.status, 'published', 'editing a live post does not change its status');
  });

  // Fix round 2 / Fix D: policy must guard live-post saves, not only the
  // publish transition — otherwise a competitor name (or any other
  // violation) can land straight on the live site through an edit, and
  // Task 11's site build fails on exactly this post until someone notices.
  test("an editor's savePost that puts a competitor name in a live post's metaTitle throws PolicyError, unchanged", async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });
    const revisionsBefore = await svc.listRevisions(post._id);

    await assert.rejects(
      () => svc.savePost({
        postId: post._id, data: { metaTitle: 'Beating Petpooja Once And For All' }, actor: editor,
      }),
      (err) => {
        assert.equal(err.name, 'PolicyError');
        assert.ok(err.violations.some((v) => v.rule === 'competitor_named'));
        return true;
      }
    );

    const unchanged = await BlogPost.findById(post._id);
    assert.equal(unchanged.metaTitle, 'How to Reduce Wrong Orders: 7 Proven Methods', 'the stored post is untouched');
    const revisionsAfter = await svc.listRevisions(post._id);
    assert.equal(revisionsAfter.length, revisionsBefore.length, 'a refused save writes no revision');
  });

  test('the same policy guard applies to restoreRevision onto a live post', async () => {
    const post = await svc.createPost({ data: goodData(), actor: editor });
    // A draft-era revision that would violate policy if it ever shipped.
    await svc.savePost({ postId: post._id, data: { metaTitle: 'Beating Petpooja | RestroBomb' }, actor: editor });
    const badRevisions = await svc.listRevisions(post._id);
    const badRevision = badRevisions[0];
    assert.equal(badRevision.snapshot.metaTitle, 'Beating Petpooja | RestroBomb');

    // Fix the title and publish for real.
    await svc.savePost({ postId: post._id, data: { metaTitle: 'How to Reduce Wrong Orders: 7 Proven Methods' }, actor: editor });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });
    const revisionsBefore = await svc.listRevisions(post._id);

    await assert.rejects(
      () => svc.restoreRevision({ postId: post._id, revisionId: badRevision._id, actor: editor }),
      (err) => {
        assert.equal(err.name, 'PolicyError');
        assert.ok(err.violations.some((v) => v.rule === 'competitor_named' || v.rule === 'brand_repeated'));
        return true;
      }
    );

    const unchanged = await BlogPost.findById(post._id);
    assert.equal(unchanged.metaTitle, 'How to Reduce Wrong Orders: 7 Proven Methods');
    const revisionsAfter = await svc.listRevisions(post._id);
    assert.equal(revisionsAfter.length, revisionsBefore.length, 'a refused restore writes no revision');
  });

  test('a live post that relates to other live posts still saves cleanly', async () => {
    // publishedSlugs() includes the post's own slug, and validateForPublish
    // already excludes a post's own slug from the dangling-link check — this
    // proves that combination doesn't false-positive on a normal live edit.
    const other = await svc.createPost({ data: goodData({ title: 'Other Live Post' }), actor: editor });
    await svc.transition({ postId: other._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: other._id, to: 'published', actor: editor });

    const post = await svc.createPost({
      data: goodData({ title: 'Related Live Post', relatedSlugs: ['other-live-post'] }),
      actor: editor,
    });
    await svc.transition({ postId: post._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: post._id, to: 'published', actor: editor });

    const saved = await svc.savePost({ postId: post._id, data: { title: 'Related Live Post, Lightly Edited' }, actor: editor });
    assert.equal(saved.title, 'Related Live Post, Lightly Edited');
    assert.equal(saved.status, 'published');
  });

  test('a writer saving a policy-violating DRAFT still succeeds: drafts are not validated on save', async () => {
    const post = await svc.createPost({
      data: goodData({ title: 'Draft With Issues' }), actor: writer,
    });
    const saved = await svc.savePost({
      postId: post._id, data: { metaTitle: 'Beating Petpooja | RestroBomb' }, actor: writer,
    });
    assert.equal(saved.metaTitle, 'Beating Petpooja | RestroBomb');
    assert.equal(saved.status, 'draft');
  });

  // ── Final review C1: a post created in the CMS must be publishable ──────
  // The editor had no date input and createPost left `date` at '', so
  // `validateForPublish` refused every CMS-born post with missing_field: date.
  // This deliberately seeds NO date anywhere.
  test('a post created from a title alone, filled in, publishes — and gets a date on the way out', async () => {
    const created = await svc.createPost({ data: { title: 'A Brand New Post' }, actor: editor });
    assert.equal(created.date, '', 'no date is invented at creation');

    await svc.savePost({
      postId: created._id,
      data: {
        metaTitle: 'A Brand New Post: What It Covers',
        metaDescription: 'Everything a new post needs to say.',
        body: new Array(50).fill('word').join(' '),
        keywords: ['qr ordering'],
      },
      actor: editor,
    });
    await svc.transition({ postId: created._id, to: 'in_review', actor: editor });
    const published = await svc.transition({ postId: created._id, to: 'published', actor: editor });

    assert.equal(published.status, 'published');
    const todayIST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    assert.equal(published.date, todayIST, 'a blank date becomes the publish day, YYYY-MM-DD in IST');
  });

  test('a date the editor chose is kept at publish, not overwritten', async () => {
    const created = await svc.createPost({ data: goodData({ date: '2026-01-05' }), actor: editor });
    await svc.transition({ postId: created._id, to: 'in_review', actor: editor });
    const published = await svc.transition({ postId: created._id, to: 'published', actor: editor });
    assert.equal(published.date, '2026-01-05');
  });

  // ── Final review I3: the reviewer must see "drafted by AI" ─────────────
  test('an AI-drafted post carries aiDrafted until it publishes, then it clears', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    assert.equal(post.aiDrafted, false);

    const drafted = await svc.savePost({ postId: post._id, data: { body: goodData().body }, actor: writer, note: 'AI draft', aiGenerated: true });
    assert.equal(drafted.aiDrafted, true);

    // A human touching it up afterwards has not verified the figures.
    const touched = await svc.savePost({ postId: post._id, data: { title: 'Touched Up By Hand' }, actor: writer });
    assert.equal(touched.aiDrafted, true, 'a later human save does not clear the flag');

    // Fetched fresh — a different session sees the same flag.
    assert.equal((await BlogPost.findById(post._id).lean()).aiDrafted, true);

    await svc.transition({ postId: post._id, to: 'in_review', actor: writer });
    assert.equal((await BlogPost.findById(post._id).lean()).aiDrafted, true, 'still flagged while in review');

    const published = await svc.transition({ postId: post._id, to: 'published', actor: editor });
    assert.equal(published.aiDrafted, false, 'publishing is the review sign-off');
  });

  test('a caller cannot clear aiDrafted through the save payload', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    await svc.savePost({ postId: post._id, data: {}, actor: writer, aiGenerated: true });
    const saved = await svc.savePost({ postId: post._id, data: { aiDrafted: false }, actor: writer });
    assert.equal(saved.aiDrafted, true);
  });

  // ── Final review I4: restore never renames a post ──────────────────────
  test('restoring an older revision keeps the current slug', async () => {
    const post = await svc.createPost({ data: goodData({ title: 'Original Title' }), actor: editor });
    await svc.savePost({ postId: post._id, data: { slug: 'renamed-on-purpose', title: 'Newer Title' }, actor: editor });
    const revisions = await svc.listRevisions(post._id);
    const original = revisions[revisions.length - 1];
    assert.equal(original.snapshot.slug, 'original-title');

    const restored = await svc.restoreRevision({ postId: post._id, revisionId: original._id, actor: editor });
    assert.equal(restored.title, 'Original Title', 'content comes back');
    assert.equal(restored.slug, 'renamed-on-purpose', 'the URL does not move');
  });

  test('restoring a revision whose old slug another post now holds does not throw', async () => {
    const post = await svc.createPost({ data: goodData({ title: 'Shared Name' }), actor: editor });
    await svc.savePost({ postId: post._id, data: { slug: 'moved-away' }, actor: editor });
    await svc.createPost({ data: goodData({ title: 'Shared Name' }), actor: editor }); // takes "shared-name"

    const revisions = await svc.listRevisions(post._id);
    const original = revisions[revisions.length - 1];
    const restored = await svc.restoreRevision({ postId: post._id, revisionId: original._id, actor: editor });
    assert.equal(restored.slug, 'moved-away');
  });

  test('the SEO fields are writable and default to blank', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    assert.equal(post.canonical, '');
    assert.equal(post.noindex, false);
    const saved = await svc.savePost({
      postId: post._id,
      data: { canonical: 'https://restrobomb.com/blog/x', ogTitle: 'Social', ogDescription: 'Card', ogImage: 'https://cdn/x.png', noindex: true },
      actor: writer,
    });
    assert.equal(saved.canonical, 'https://restrobomb.com/blog/x');
    assert.equal(saved.ogTitle, 'Social');
    assert.equal(saved.ogDescription, 'Card');
    assert.equal(saved.ogImage, 'https://cdn/x.png');
    assert.equal(saved.noindex, true);
  });

  test('publishedSlugs lists only published posts', async () => {
    const live = await svc.createPost({ data: goodData({ title: 'Live One' }), actor: editor });
    await svc.transition({ postId: live._id, to: 'in_review', actor: editor });
    await svc.transition({ postId: live._id, to: 'published', actor: editor });
    await svc.createPost({ data: goodData({ title: 'Still Drafting' }), actor: editor });

    assert.deepEqual(await svc.publishedSlugs(), ['live-one']);
  });
});
