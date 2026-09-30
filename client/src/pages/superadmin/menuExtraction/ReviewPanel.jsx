import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import {
  getMenuExtraction, retryMenuFile, saveMenuDraft, commitMenuExtraction, undoMenuExtraction,
} from '../../../api/superadminMenuExtraction.js';
import {
  initReviewState, reviewReducer, selectCommitBlockers, selectWarningCount, selectCategories, parsePriceInput,
} from './reviewReducer.js';
import { FILE_ERROR_TEXT, FILE_ERROR_FALLBACK, ISSUE_TEXT } from './fileErrors.js';

const POLL_MS = 3000;
const AUTOSAVE_MS = 1500;
const USD_TO_INR = 84; // display only
const WARN_TEXT = {
  price_unreadable: 'price unreadable', price_outlier: 'price looks wrong', low_confidence: 'low confidence', uncategorised: 'no category',
  existing_variants_kept: "Existing item has size prices — they won't change; edit them in the menu",
};
// Browsers other than Safari cannot render HEIC/HEIF in <img>; link to the file like a PDF.
const LINK_ONLY_MIMES = new Set(['application/pdf', 'image/heic', 'image/heif']);
// A budget failure would fail again on retry — the cap is per job.
const NO_RETRY_ERRORS = new Set(['budget']);

export default function ReviewPanel({ restaurantId, jobId, onBack }) {
  const [job, setJob] = useState(null);
  const [state, dispatch] = useReducer(reviewReducer, initReviewState([]));
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const saveTimer = useRef(null);
  const currentJob = useRef(null);
  // Latest values for cleanup / async paths, which must not read stale closures.
  const latest = useRef({ rows: [], dirty: false, status: null, restaurantId, jobId });
  const savedRows = useRef(null);

  useEffect(() => {
    latest.current = { rows: state.rows, dirty: state.dirty, status: job?.status ?? null, restaurantId, jobId };
  });

  // Ownership marker set in an effect (never during render) so StrictMode's simulated
  // unmount/remount re-arms it. A response for another job, or after unmount, is dropped.
  useEffect(() => {
    currentJob.current = jobId;
    return () => { currentJob.current = null; };
  }, [jobId]);

  const load = useCallback(async () => {
    const data = await getMenuExtraction(restaurantId, jobId);
    if (currentJob.current !== jobId) return null;
    setJob(data.job);
    dispatch({ type: 'load', rows: data.rows });
    return data.job;
  }, [restaurantId, jobId]);

  // Save the current rows once if there are unsaved edits. Resolves immediately otherwise.
  const flush = useCallback(() => {
    const l = latest.current;
    clearTimeout(saveTimer.current);
    if (!l.dirty || l.status !== 'review' || savedRows.current === l.rows) return Promise.resolve();
    savedRows.current = l.rows;
    return saveMenuDraft(l.restaurantId, l.jobId, l.rows).catch((err) => {
      savedRows.current = null;
      throw err;
    });
  }, []);

  useEffect(() => {
    setJob(null);
    setMessage(null);
    setPage(0);
    setBusy(false);
    return () => { flush().catch(() => {}); };
  }, [restaurantId, jobId, flush]);

  useEffect(() => {
    load().catch(() => {
      if (currentJob.current === jobId) setMessage({ kind: 'error', text: 'Could not load this import' });
    });
  }, [load, jobId]);

  // Poll only while extracting — keyed on status so a Retry (which flips the job back
  // to extracting) restarts it.
  const extracting = job?.status === 'extracting';
  useEffect(() => {
    if (!extracting) return undefined;
    const timer = setInterval(() => {
      load().catch(() => {
        if (currentJob.current === jobId) setMessage({ kind: 'error', text: 'Could not load this import' });
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [extracting, load, jobId]);

  useEffect(() => {
    if (!state.dirty || job?.status !== 'review') return undefined;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      flush().catch(() => {
        if (currentJob.current === jobId) setMessage({ kind: 'error', text: 'Draft not saved — keep this tab open' });
      });
    }, AUTOSAVE_MS);
    return () => clearTimeout(saveTimer.current);
  }, [state, job?.status, jobId, flush]);

  if (!job) return <p className="text-sm text-gray-500">Loading…</p>;

  const blockers = selectCommitBlockers(state.rows);
  const warningCount = selectWarningCount(state.rows);
  const categories = selectCategories(state.rows);
  const canCommit = job.status === 'review' && state.rows.some((r) => r.include) && !blockers.noPrice && !blockers.vegUnknown && !blockers.duplicate && !busy;
  const pageRows = state.rows.filter((r) => r.fileIndex === page);
  const file = job.files[page];

  async function act(fn, ok) {
    setBusy(true);
    setMessage(null);
    try {
      const out = await fn();
      if (currentJob.current !== jobId) return;
      if (out?.errors?.length) {
        setMessage({ kind: 'warning', text: `${ok(out)}. ${out.errors.length} row(s) failed: ${out.errors.map((e) => e.message).join('; ')}` });
      } else if (ok) {
        setMessage({ kind: 'success', text: ok(out) });
      }
      await load();
    } catch (err) {
      if (currentJob.current === jobId) setMessage({ kind: 'error', text: err.response?.data?.error || 'Something went wrong' });
    } finally {
      if (currentJob.current === jobId) setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => { flush().catch(() => {}); onBack(); }} className="text-sm text-gray-600 hover:underline">← All imports</button>
        <span className="text-xs text-gray-500">Extraction cost ₹{((job.totals?.costUsd || 0) * USD_TO_INR).toFixed(2)}</span>
      </div>

      {job.status === 'extracting' && <Alert>Reading the menu… this page refreshes on its own.</Alert>}
      {message && <Alert variant={message.kind}>{message.text}</Alert>}

      <ul className="flex flex-wrap gap-2 text-xs">
        {job.files.map((f, i) => (
          <li key={f.name} className={`rounded-lg border px-3 py-2 ${i === page ? 'border-gray-900' : 'border-gray-200'}`}>
            <button type="button" onClick={() => setPage(i)} className="font-medium">{f.name}</button>
            <span className="ml-2 text-gray-500">{f.status}</span>
            {f.issues?.length > 0 && <div className="text-amber-700">{f.issues.map((x) => ISSUE_TEXT[x] || x).join(', ')}</div>}
            {f.status === 'failed' && (
              <div className="mt-1 max-w-xs text-red-700">
                {FILE_ERROR_TEXT[f.error] ?? FILE_ERROR_FALLBACK}
                {job.status === 'review' && !NO_RETRY_ERRORS.has(f.error) && (
                  <button type="button" aria-label={`Retry ${f.name}`} className="ml-2 underline"
                    onClick={() => act(async () => { await flush(); return retryMenuFile(restaurantId, jobId, i); })}>Retry</button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-gray-200 bg-gray-50 p-2">
          {file?.url && !LINK_ONLY_MIMES.has(file.mime) && <img src={file.url} alt={`Source ${file.name}`} className="max-h-[70vh] w-full object-contain" />}
          {file?.url && LINK_ONLY_MIMES.has(file.mime) && <a href={file.url} target="_blank" rel="noreferrer" className="text-sm underline">Open {file.name}</a>}
          {!file?.url && <p className="p-4 text-sm text-gray-500">Source image no longer stored.</p>}
        </div>

        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-500">
              <tr><th className="p-2">Use</th><th className="p-2">Item</th><th className="p-2">Category</th><th className="p-2">Price</th><th className="p-2">Veg</th><th className="p-2">Match</th></tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.rowId} className={r.warnings?.length ? 'bg-amber-50' : ''}>
                  <td className="p-2"><input type="checkbox" checked={r.include} aria-label={`Include ${r.name}`} disabled={job.status !== 'review'}
                    onChange={() => dispatch({ type: 'toggle', rowId: r.rowId })} /></td>
                  <td className="p-2">
                    <input value={r.name} aria-label="Name" className="w-full rounded border px-1" disabled={job.status !== 'review'}
                      onChange={(e) => dispatch({ type: 'edit', rowId: r.rowId, field: 'name', value: e.target.value })} />
                    <input value={r.description ?? ''} aria-label={`Description for ${r.name}`} placeholder="Description" disabled={job.status !== 'review'}
                      className="mt-1 w-full rounded border px-1 text-xs text-gray-600"
                      onChange={(e) => dispatch({ type: 'edit', rowId: r.rowId, field: 'description', value: e.target.value })} />
                    {r.warnings?.length > 0 && <div className="text-xs text-amber-700">{r.warnings.map((w) => WARN_TEXT[w] || w).join(', ')}</div>}
                  </td>
                  <td className="p-2">
                    <input value={r.category} aria-label="Category" list="menu-categories" className="w-full rounded border px-1" disabled={job.status !== 'review'}
                      onChange={(e) => dispatch({ type: 'edit', rowId: r.rowId, field: 'category', value: e.target.value })} />
                  </td>
                  <td className="p-2">
                    {r.variants?.length > 0 ? r.variants.map((v, i) => {
                      const label = v.label || `Size ${i + 1}`;
                      return (
                        <label key={`${r.rowId}:v${i}:${v.price}`} className="flex items-center gap-1 text-xs text-gray-500">
                          <span className="w-12 truncate">{label}</span>
                          <input defaultValue={v.price ?? ''} aria-label={`${label} price for ${r.name}`} className="w-20 rounded border px-1 text-sm text-gray-900" disabled={job.status !== 'review'}
                            onBlur={(e) => dispatch({ type: 'editVariant', rowId: r.rowId, index: i, value: parsePriceInput(e.target.value) })} />
                        </label>
                      );
                    }) : (
                      <input key={`${r.rowId}:${r.price}`} defaultValue={r.price ?? ''} aria-label="Price" className="w-20 rounded border px-1" disabled={job.status !== 'review'}
                        onBlur={(e) => dispatch({ type: 'edit', rowId: r.rowId, field: 'price', value: parsePriceInput(e.target.value) })} />
                    )}
                    {r.priceText && <div className="text-xs text-gray-400">printed: {r.priceText}</div>}
                  </td>
                  <td className="p-2">
                    <select value={r.isVeg == null ? '' : String(r.isVeg)} aria-label="Veg" disabled={job.status !== 'review'}
                      onChange={(e) => dispatch({ type: 'edit', rowId: r.rowId, field: 'isVeg', value: e.target.value === '' ? null : e.target.value === 'true' })}>
                      <option value="">?</option><option value="true">Veg</option><option value="false">Non-veg</option>
                    </select>
                  </td>
                  <td className="p-2 text-xs">{r.match === 'update' ? `Updates · ${r.currentPrice} → ${(r.variants?.length ? r.variants[0]?.price : r.price) ?? '?'}` : 'New'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <datalist id="menu-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </div>
      </div>

      {job.status === 'review' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white p-3 text-sm">
          <CategoryMerge categories={categories} onMerge={(from, to) => dispatch({ type: 'renameCategory', from, to })} />
          {blockers.vegUnknown > 0 && (
            <>
              <span className="text-red-700">{blockers.vegUnknown} row(s): veg/non-veg unknown</span>
              <Button variant="secondary" onClick={() => dispatch({ type: 'setUnknownVeg', isVeg: true })}>Mark unknown as veg</Button>
              <Button variant="secondary" onClick={() => dispatch({ type: 'setUnknownVeg', isVeg: false })}>Mark unknown as non-veg</Button>
            </>
          )}
          {blockers.noPrice > 0 && <span className="text-red-700">{blockers.noPrice} row(s) have no price — fix or untick</span>}
          {blockers.duplicate > 0 && <span className="text-red-700">{blockers.duplicate} row(s) duplicate another dish in the same category — rename or untick</span>}
          <span className="ml-auto text-gray-500">{warningCount} with warnings</span>
          <Button disabled={!canCommit} onClick={() => act(() => { clearTimeout(saveTimer.current); return commitMenuExtraction(restaurantId, jobId, state.rows); },
            (o) => `Committed: ${o.created} created, ${o.updated} updated, ${o.skipped} skipped`)}>Commit to menu</Button>
        </div>
      )}

      {job.status === 'committed' && (
        <div className="flex items-center gap-3 text-sm">
          <span>{job.commit?.created} created · {job.commit?.updated} updated · {job.commit?.skipped} skipped</span>
          <Button variant="secondary" disabled={busy} onClick={() => act(() => undoMenuExtraction(restaurantId, jobId),
            (o) => `Undone: ${o.deleted} removed, ${o.restored} restored`)}>Undo import</Button>
        </div>
      )}
    </div>
  );
}

function CategoryMerge({ categories, onMerge }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  return (
    <span className="flex items-center gap-1">
      <select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Category to rename">
        <option value="">Rename / merge…</option>
        {categories.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <input value={to} onChange={(e) => setTo(e.target.value)} list="menu-categories" placeholder="into" aria-label="New category" className="w-32 rounded border px-1" />
      <Button variant="secondary" disabled={!from || !to.trim()} onClick={() => { onMerge(from, to.trim()); setFrom(''); setTo(''); }}>Apply</Button>
    </span>
  );
}
