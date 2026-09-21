import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import * as pagesApi from '../api/sitePages.js';
import { uploadImage } from '../api/cms.js';
import SeoForm, { EMPTY_SEO } from './SeoForm.jsx';
import SchemaForm from './SchemaForm.jsx';
import { previewState, contentChanges } from './pageEditorState.js';
import { useUnsavedChangesWarning, stableStringify } from '../useUnsavedChanges.js';

const STATUS = { none: 'Live — no pending changes', draft: 'Draft', in_review: 'In review' };
const SEO_LABELS = {
  metaTitle: 'Meta title', metaDescription: 'Meta description', canonical: 'Canonical URL',
  ogTitle: 'Social title', ogDescription: 'Social description', ogImage: 'Social image', noindex: 'Hide from search engines',
};
const POLL_MS = 5000;

const seoOf = (page) => ({ ...EMPTY_SEO, ...(page.draft?.seo ?? page.live?.seo ?? {}) });
const contentOf = (page) => page.draft?.content ?? page.live?.content ?? null;
const shown = (value) => (typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value || '(blank — uses the default)');
const shownContent = (value) => (value === undefined ? '—' : String(value));

export default function StaticPageEditorPage() {
  const { id } = useParams();
  const [page, setPage] = useState(null);
  const [entry, setEntry] = useState(null);
  const [schema, setSchema] = useState(null);
  const [viewer, setViewer] = useState({ canPublish: false });
  const [seo, setSeo] = useState(EMPTY_SEO);
  const [content, setContent] = useState(null);
  const [previewBuild, setPreviewBuild] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [tab, setTab] = useState('seo');
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revisions, setRevisions] = useState([]);

  const adopt = (p) => { setPage(p); setSeo(seoOf(p)); setContent(contentOf(p)); };
  // Every save, submit, restore and approval adopts the page the server sent
  // back, so "unsaved" is simply: the form no longer matches that page.
  const dirty = page
    ? stableStringify({ seo, content }) !== stableStringify({ seo: seoOf(page), content: contentOf(page) })
    : false;
  useUnsavedChangesWarning(dirty);
  const refreshRevisions = () =>
    pagesApi.listRevisions(id).then(({ revisions: r }) => setRevisions(r || [])).catch(() => {});

  useEffect(() => {
    pagesApi.getPage(id).then(({ page: p, entry: e, schema: s, previewBuild: b, previewUrl: u, viewer: v }) => {
      adopt(p);
      setEntry(e);
      setSchema(s || null);
      setPreviewBuild(b || null);
      setPreviewUrl(u || '');
      // Missing viewer means the restrictive default, as in BlogEditorPage.
      setViewer(v || { canPublish: false });
      if (p.route === '@shared') setTab('content');
    });
    refreshRevisions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const preview = previewState(page, previewBuild);

  // While a preview builds, watch only the build's status. Re-reading the
  // whole page here would replace the form and throw away edits on screen.
  useEffect(() => {
    if (preview !== 'building') return undefined;
    const timer = setInterval(() => {
      pagesApi.getPage(id).then(({ previewBuild: b }) => setPreviewBuild(b || null)).catch(() => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [preview, id]);

  if (!page) return <div className="p-8 text-gray-500">Loading…</div>;

  const isShared = page.route === '@shared';
  const inReview = page.draftStatus === 'in_review';
  // Content is editable once the page has cut over to the CMS and its
  // schema exists; until then the tab explains when it will be.
  const contentEditable = entry?.contentSource === 'cms' && !!schema;
  const hasActions = !isShared || contentEditable;

  async function run(fn) {
    setBusy(true); setProblems([]); setError(''); setNotice('');
    try {
      return await fn();
    } catch (err) {
      const data = err?.response?.data;
      if (data?.violations) setProblems(data.violations);
      setError(data?.error || 'Something went wrong');
      return null;
    } finally {
      setBusy(false);
    }
  }

  const saveOnly = async () => {
    const body = { draftRevision: page.draftRevision };
    if (!isShared) body.seo = seo;
    if (contentEditable) body.content = content;
    const { page: p, advice } = await pagesApi.saveDraft(id, body);
    adopt(p);
    setProblems([...(advice?.errors || []), ...(advice?.warnings || [])]);
    return p;
  };

  const save = () => run(async () => {
    await saveOnly();
    setNotice('Draft saved. Nothing changes on the site until an editor approves it.');
    await refreshRevisions();
  });

  const submit = () => run(async () => {
    const saved = await saveOnly();
    const { page: p, build } = await pagesApi.transitionPage(id, 'submit', saved.draftRevision);
    adopt(p);
    if (build) setPreviewBuild(build);
    setNotice('Submitted for review.');
    await refreshRevisions();
  });

  // Every action carries the revision on screen, so Approve applies exactly
  // the diff the approver read — never a draft resubmitted since.
  const act = (action, message) => run(async () => {
    const { page: p } = await pagesApi.transitionPage(id, action, page.draftRevision);
    adopt(p);
    setNotice(message);
    await refreshRevisions();
  });

  const restore = (revisionId) => run(async () => {
    const { page: p } = await pagesApi.restoreRevision(id, revisionId);
    adopt(p);
    setNotice('That version is now the draft. Submit it to send it for review.');
    await refreshRevisions();
  });

  // Queuing a preview changes no draft, so the form keeps whatever is on it.
  const rebuild = () => run(async () => {
    const { page: p, build } = await pagesApi.requestPreview(id);
    setPage(p);
    setPreviewBuild(build);
  });

  const liveSeo = { ...EMPTY_SEO, ...(page.live?.seo || {}) };
  const draftSeo = { ...EMPTY_SEO, ...(page.draft?.seo || {}) };
  const changed = Object.keys(SEO_LABELS).filter((k) => liveSeo[k] !== draftSeo[k]);
  const changedContent = contentEditable ? contentChanges(page.live?.content, page.draft?.content) : [];

  return (
    <div className="space-y-4 p-6">
      <Link to="/pages" className="text-sm text-gray-400 hover:text-gray-600">← Back to pages</Link>

      <div>
        <h1 className="text-xl font-semibold text-gray-900">{page.label}</h1>
        <p className="font-mono text-xs text-gray-400">{page.route}</p>
        <p className="mt-1 text-sm text-gray-600">Status: {STATUS[page.draftStatus]}</p>
      </div>

      {notice && <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-emerald-900">{notice}</div>}
      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-800">
          <p>{error}</p>
          {problems.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-sm">
              {problems.map((p, i) => <li key={i}>{p.message}</li>)}
            </ul>
          )}
        </div>
      )}

      <div role="tablist" className="flex gap-2 border-b">
        <button type="button" role="tab" aria-selected={tab === 'content'} className={`px-3 py-2 ${tab === 'content' ? 'border-b-2 border-gray-900 font-medium' : 'text-gray-500'}`} onClick={() => setTab('content')}>
          Content
        </button>
        {!isShared && (
          <button type="button" role="tab" aria-selected={tab === 'seo'} className={`px-3 py-2 ${tab === 'seo' ? 'border-b-2 border-gray-900 font-medium' : 'text-gray-500'}`} onClick={() => setTab('seo')}>
            SEO Settings
          </button>
        )}
      </div>

      {tab === 'content' && (contentEditable ? (
        <SchemaForm
          schema={schema}
          value={content}
          onChange={setContent}
          // Read-only in review, for the same reason as the SEO form below.
          disabled={busy || inReview}
          problems={problems}
          uploadImage={uploadImage}
        />
      ) : (
        <div className="rounded-lg border bg-gray-50 p-4 text-gray-700">
          Content for this page is still served from code. It becomes editable here in wave {entry?.wave ?? '—'}.
        </div>
      ))}

      {tab === 'seo' && !isShared && (
        <SeoForm
          value={seo}
          onChange={setSeo}
          path={page.route}
          defaults={page.seoDefaults || {}}
          // Read-only in review: Approve applies the submitted draft, not the
          // form, so an edit made here would be silently dropped.
          disabled={busy || inReview}
          problems={problems}
          uploadImage={uploadImage}
        />
      )}

      {inReview && viewer.canPublish && !isShared && (
        <table aria-label="Changes waiting for approval" className="w-full rounded-lg border bg-white text-sm">
          <caption className="p-2 text-left font-semibold text-gray-900">Changes waiting for approval</caption>
          <thead>
            <tr className="text-left text-gray-500"><th className="p-2">Field</th><th className="p-2">Live</th><th className="p-2">Proposed</th></tr>
          </thead>
          <tbody>
            {changed.length === 0 && <tr><td className="p-2 text-gray-500" colSpan={3}>No SEO changes.</td></tr>}
            {changed.map((k) => (
              <tr key={k} className="border-t align-top">
                <td className="p-2 font-medium">{SEO_LABELS[k]}</td>
                <td className="p-2 text-gray-500">{shown(liveSeo[k])}</td>
                <td className="p-2 text-gray-900">{shown(draftSeo[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {inReview && viewer.canPublish && contentEditable && (
        <table aria-label="Content changes waiting for approval" className="w-full rounded-lg border bg-white text-sm">
          <caption className="p-2 text-left font-semibold text-gray-900">Content changes waiting for approval</caption>
          <thead>
            <tr className="text-left text-gray-500"><th className="p-2">Field</th><th className="p-2">Live</th><th className="p-2">Proposed</th></tr>
          </thead>
          <tbody>
            {changedContent.length === 0 && <tr><td className="p-2 text-gray-500" colSpan={3}>No content changes.</td></tr>}
            {changedContent.map((c) => (
              <tr key={c.path} className="border-t align-top">
                <td className="p-2 font-mono text-xs">{c.path}</td>
                <td className="p-2 text-gray-500">{shownContent(c.live)}</td>
                <td className="p-2 text-gray-900">{shownContent(c.proposed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {preview !== 'none' && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 text-sm">
          {preview === 'missing' && <span className="text-gray-600">No preview has been built for this draft yet.</span>}
          {preview === 'building' && <span className="text-blue-800">Building the preview — this takes a minute or two.</span>}
          {preview === 'failed' && <span className="text-red-700">The preview build failed. The live site is unaffected.</span>}
          {preview === 'ready' && (
            <a href={previewUrl} target="_blank" rel="noreferrer" className="text-blue-700 underline">Open preview</a>
          )}
          {preview === 'stale' && (
            <>
              <span className="text-amber-700">The preview is out of date — the draft changed after it was built.</span>
              <a href={previewUrl} target="_blank" rel="noreferrer" className="text-blue-700 underline">Open the older preview</a>
            </>
          )}
          {(preview === 'missing' || preview === 'failed') && (
            <button type="button" disabled={busy} className="rounded border px-3 py-1" onClick={rebuild}>Build preview</button>
          )}
          {preview === 'stale' && (
            <button type="button" disabled={busy} className="rounded border px-3 py-1" onClick={rebuild}>Rebuild preview</button>
          )}
        </div>
      )}

      {hasActions && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className="rounded bg-gray-900 px-4 py-2 text-white" onClick={save}>Save draft</button>
          {!inReview && (
            <button type="button" disabled={busy} className="rounded border px-4 py-2" onClick={submit}>Submit for review</button>
          )}
          {inReview && viewer.canPublish && (
            <>
              <button type="button" disabled={busy} className="rounded bg-emerald-600 px-4 py-2 text-white" onClick={() => act('approve', 'Applied. The site rebuilds in a minute or two.')}>Approve</button>
              <button type="button" disabled={busy} className="rounded border px-4 py-2" onClick={() => act('reject', 'Sent back to draft.')}>Reject</button>
            </>
          )}
          {page.draftStatus !== 'none' && (
            <button type="button" disabled={busy} className="rounded border px-4 py-2 text-red-700" onClick={() => act('discard', 'Draft discarded.')}>Discard draft</button>
          )}
        </div>
      )}

      {revisions.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-gray-700">History</h2>
          <ul className="divide-y rounded-lg border bg-white text-sm">
            {revisions.map((r) => (
              <li key={r._id} className="flex items-center gap-3 px-3 py-2">
                <span className="w-16 text-gray-500">{r.kind}</span>
                <span className="text-gray-700">{new Date(r.createdAt).toLocaleString('en-IN')}</span>
                <span className="truncate text-gray-400">{r.snapshot?.seo?.metaTitle || ''}</span>
                <button type="button" disabled={busy} className="ml-auto rounded border px-2 py-0.5" onClick={() => restore(r._id)}>Restore</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
