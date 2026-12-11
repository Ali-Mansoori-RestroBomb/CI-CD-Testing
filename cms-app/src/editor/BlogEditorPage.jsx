import { useEffect, useState } from 'react';
import { useUnsavedChangesWarning, stableStringify } from '../useUnsavedChanges.js';
import { Link, useParams } from 'react-router-dom';
import * as cmsApi from '../api/cms.js';
import SeoForm from './SeoForm.jsx';

const CATEGORIES = ['Operations', 'Technology', 'Growth', 'Industry'];

const INPUT = 'mt-1 w-full rounded border px-3 py-2 disabled:bg-gray-100 disabled:text-gray-500';

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Which actions a post's current status offers. */
function actionsFor(status) {
  if (status === 'draft') return [{ to: 'in_review', label: 'Submit for review' }];
  if (status === 'in_review') return [{ to: 'published', label: 'Publish' }, { to: 'draft', label: 'Back to draft' }];
  if (status === 'published') return [{ to: 'draft', label: 'Unpublish' }];
  return [];
}

/**
 * Leaving or entering `published` is an editor's call — same rule the server
 * enforces in blogPost.service.js's `transition`/`assertCanTouchLive`.
 */
function requiresPublishPermission(status, to) {
  return to === 'published' || status === 'published';
}

export default function BlogEditorPage() {
  const { id } = useParams();
  const [post, setPost] = useState(null);
  const [viewer, setViewer] = useState({ canPublish: false });
  const [form, setForm] = useState(null);
  // The form as the server last stored it (plus the slug), to tell whether
  // what is on screen would be lost by leaving.
  const [lastSaved, setLastSaved] = useState(null);
  const [slugUnlocked, setSlugUnlocked] = useState(false);
  const [violations, setViolations] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('post');
  const [previewUrl, setPreviewUrl] = useState('');

  useEffect(() => {
    cmsApi.getPost(id).then(({ post: p, viewer: v, previewUrl: u }) => {
      setPost(p);
      setPreviewUrl(u || '');
      // A missing `viewer` (defensive — every current server response sends
      // one) means the restrictive default: treat the viewer as unable to
      // publish rather than silently unlocking live-post editing.
      setViewer(v || { canPublish: false });
      const loaded = {
        title: p.title, metaTitle: p.metaTitle, metaDescription: p.metaDescription,
        body: p.body, category: p.category, date: p.date || '',
        keywords: (p.keywords || []).join(', '),
        relatedSlugs: (p.relatedSlugs || []).join(', '),
        heroImage: p.heroImage || '',
        canonical: p.canonical || '', ogTitle: p.ogTitle || '', ogDescription: p.ogDescription || '',
        ogImage: p.ogImage || '', noindex: !!p.noindex,
      };
      setForm(loaded);
      setLastSaved({ ...loaded, slug: p.slug });
    });
  }, [id]);

  const dirty = Boolean(form && post && lastSaved)
    && stableStringify({ ...form, slug: post.slug }) !== stableStringify(lastSaved);
  useUnsavedChangesWarning(dirty);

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
    const { post: saved, viewer: v } = await cmsApi.updatePost(id, payload());
    setPost(saved);
    setLastSaved({ ...form, slug: saved.slug });
    if (v) setViewer(v);
  });

  const move = (to) => run(async () => {
    await cmsApi.updatePost(id, payload());
    const { post: moved, viewer: v } = await cmsApi.transitionPost(id, to);
    setPost(moved);
    // Publishing fills in a blank date server-side; show what it chose.
    const next = moved?.date ? { ...form, date: moved.date } : form;
    setForm(next);
    setLastSaved({ ...next, slug: moved.slug });
    if (v) setViewer(v);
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
    // The server saved exactly these fields; anything else on screen is
    // still as unsaved as it was.
    setLastSaved((s) => ({
      ...s, body: drafted.body,
      metaTitle: drafted.metaTitle || s.metaTitle,
      metaDescription: drafted.metaDescription || s.metaDescription,
    }));
    // The server stored the flag on the post; mirror it so the banner shows
    // now, not only on the next load.
    setPost((p) => ({ ...p, aiDrafted: drafted.aiDrafted ?? true }));
  });

  const uploadHero = (e) => {
    const file = e.target.files?.[0];
    if (!file) return undefined;
    return run(async () => {
      const url = await cmsApi.uploadImage(await readAsDataUrl(file));
      setForm((f) => ({ ...f, heroImage: url }));
    });
  };

  const held = post.policyHold?.held;
  // Stamped on first publication and never cleared; the server refuses a new
  // slug from then on (blogPost.service savePost), so don't offer one.
  const urlIsPermanent = Boolean(post.publishedAt);
  const canPublishNow = !!viewer?.canPublish;
  const isLive = post.status === 'published';
  // The server refuses a writer's save/restore of a live post outright (403).
  // The UI mirrors that up front so nobody fills in a form only to be
  // refused at the end — the server stays the actual guard.
  const readOnly = isLive && !canPublishNow;

  return (
    <div className="p-6 space-y-4">
      <Link to="/blog" className="text-sm text-gray-400 hover:text-gray-600">
        ← Back to posts
      </Link>

      {readOnly && (
        <div className="rounded-lg border border-gray-300 bg-gray-50 p-4 text-gray-700">
          This post is live. Only an editor can change a live post.
        </div>
      )}

      {isLive && !readOnly && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-900">
          This post is live. Saving updates the live site right away.
        </div>
      )}

      {held && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-900">
          <strong>This post is held from publishing.</strong> {post.policyHold.reason}
        </div>
      )}

      {post.status === 'in_review' && previewUrl && (
        <div className="rounded-lg border bg-white p-3 text-sm text-gray-700">
          Waiting for review. See it on the preview site:{' '}
          <a href={previewUrl} target="_blank" rel="noreferrer" className="text-blue-700 underline">{previewUrl}</a>
          <span className="text-gray-500"> — rebuilt each time a post is submitted, so allow a minute or two.</span>
        </div>
      )}

      {/* Keyed on the stored flag, so the editor reviewing the post — usually
          in a different session from whoever clicked Draft with AI — sees it
          too. It clears when the post publishes. */}
      {post.aiDrafted && (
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

      <div role="tablist" className="flex gap-2 border-b">
        {[['post', 'Post'], ['seo', 'SEO Settings']].map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`px-3 py-2 ${tab === key ? 'border-b-2 border-gray-900 font-medium' : 'text-gray-500'}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'post' && (
      <>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block">
          <span className="text-sm text-gray-600">Title</span>
          <input
            className="mt-1 w-full rounded border px-3 py-2 disabled:bg-gray-100 disabled:text-gray-500"
            value={form.title}
            onChange={set('title')}
            disabled={readOnly}
          />
        </label>

        {/*
          Not a <label> wrapping both controls: happy-dom's `element.labels`
          associates every labelable descendant of a wrapping <label> with
          it (not just the first, which is what the spec and jsdom do), so
          getByLabelText(/slug/i) matched the "Change slug" button too once
          it shared a <label> with the input. The plain <span> caption plus
          the input's own `aria-label="Slug"` is unambiguous either way.
        */}
        <div className="block">
          <span className="text-sm text-gray-600">Slug</span>
          <div className="mt-1 flex gap-2">
            <input
              aria-label="Slug"
              readOnly={!slugUnlocked || readOnly}
              disabled={readOnly}
              className="w-full rounded border px-3 py-2 disabled:bg-gray-100 disabled:text-gray-500"
              value={post.slug}
              onChange={(e) => setPost((p) => ({ ...p, slug: e.target.value }))}
            />
            {!slugUnlocked && !readOnly && !urlIsPermanent && (
              <button type="button" className="whitespace-nowrap rounded border px-3" onClick={() => setSlugUnlocked(true)}>
                Change slug
              </button>
            )}
          </div>
          {urlIsPermanent && (
            <p className="mt-1 text-xs text-gray-500">
              This post has been published, so its URL is permanent — links and search rankings point at it.
            </p>
          )}
          {slugUnlocked && !readOnly && !urlIsPermanent && (
            <p className="mt-1 text-xs text-amber-700">
              Choose carefully: the URL becomes permanent once the post is published.
            </p>
          )}
        </div>

        <label className="block">
          <span className="text-sm text-gray-600">Category</span>
          <select
            className="mt-1 w-full rounded border px-3 py-2 disabled:bg-gray-100 disabled:text-gray-500"
            value={form.category}
            onChange={set('category')}
            disabled={readOnly}
          >
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>

        <div className="block">
          <label className="block">
            <span className="text-sm text-gray-600">Publish date</span>
            <input type="date" className={INPUT} value={form.date} onChange={set('date')} disabled={readOnly} />
          </label>
          <p className="mt-1 text-xs text-gray-500">Left blank, it is set to the day the post publishes.</p>
        </div>

        <label className="block">
          <span className="text-sm text-gray-600">Keywords (comma-separated)</span>
          <input className={INPUT} value={form.keywords} onChange={set('keywords')} disabled={readOnly} />
        </label>

        <label className="block">
          <span className="text-sm text-gray-600">Related posts (comma-separated, as they appear in the post URL)</span>
          <input
            className={INPUT}
            value={form.relatedSlugs}
            onChange={set('relatedSlugs')}
            placeholder="qr-code-ordering-guide, why-qsrs-need-a-kds"
            disabled={readOnly}
          />
        </label>

        {/* Two separate labels, not one wrapping both inputs: happy-dom ties
            every labelable descendant of a wrapping <label> to it. */}
        <div className="block">
          <label className="block">
            <span className="text-sm text-gray-600">Hero image URL</span>
            <input className={INPUT} value={form.heroImage} onChange={set('heroImage')} disabled={readOnly} />
          </label>
          {!readOnly && (
            <label className="mt-2 inline-block cursor-pointer rounded border px-3 py-1 text-sm">
              Upload hero image
              <input type="file" accept="image/*" className="sr-only" onChange={uploadHero} disabled={busy} />
            </label>
          )}
          {form.heroImage && <img src={form.heroImage} alt="" className="mt-2 h-24 rounded object-cover" />}
        </div>
      </div>

      <label className="block">
        <span className="text-sm text-gray-600">Body (Markdown)</span>
        <textarea
          className="mt-1 h-96 w-full rounded border px-3 py-2 font-mono text-sm disabled:bg-gray-100 disabled:text-gray-500"
          value={form.body}
          onChange={set('body')}
          disabled={readOnly}
        />
      </label>
      </>
      )}

      {tab === 'seo' && (
        <SeoForm
          value={{
            metaTitle: form.metaTitle, metaDescription: form.metaDescription, canonical: form.canonical,
            ogTitle: form.ogTitle, ogDescription: form.ogDescription, ogImage: form.ogImage, noindex: form.noindex,
          }}
          onChange={(seo) => setForm((f) => ({ ...f, ...seo }))}
          path={`/blog/${post.slug}`}
          disabled={readOnly}
          problems={violations}
          uploadImage={cmsApi.uploadImage}
        />
      )}

      <div className="flex flex-wrap gap-2">
        {!readOnly && (
          <button type="button" disabled={busy} className="rounded bg-gray-900 px-4 py-2 text-white" onClick={save}>Save</button>
        )}
        {post.status === 'draft' && (
          <button type="button" disabled={busy} className="rounded border px-4 py-2" onClick={draft}>Draft with AI</button>
        )}
        {actionsFor(post.status)
          .filter((a) => !(held && a.to === 'published'))
          .filter((a) => canPublishNow || !requiresPublishPermission(post.status, a.to))
          .map((a) => (
            <button key={a.to} type="button" disabled={busy} className="rounded border px-4 py-2" onClick={() => move(a.to)}>
              {a.label}
            </button>
          ))}
      </div>
    </div>
  );
}
