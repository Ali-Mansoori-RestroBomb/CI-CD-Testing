import { useState, useRef, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import UploadDropzone from './UploadDropzone.jsx';
import MappingPreview from './MappingPreview.jsx';
import { uploadImport, subscribeProgress, submitMapping, confirmImport, cancelImport } from '../../../api/connect.js';

const PHASE_LABELS = {
  uploading: 'Uploading…',
  parsing: 'Parsing your file…',
  mapping_required: 'Reviewing column mapping…',
  ingesting: 'Importing your data…',
  aggregating: 'Finalising…',
  completed: 'Done',
};

export default function ConnectImportPage() {
  const navigate = useNavigate();
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState(null);
  const [progress, setProgress] = useState(null);
  const [importId, setImportId] = useState(null);
  const [error, setError] = useState(null);
  const [needsConsent, setNeedsConsent] = useState(false);
  const [preview, setPreview] = useState(null);
  const [overrideMap, setOverrideMap] = useState({});
  const unsubRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      unsubRef.current?.();
    };
  }, []);

  async function handleStart() {
    setBusy(true);
    setError(null);
    setPhase('uploading');
    try {
      const res = await uploadImport(files);
      setImportId(res.importId);
      setPhase(res.status || 'parsing');
      unsubRef.current = subscribeProgress(res.importId, ({ event, data }) => {
        if (!mountedRef.current) return;
        if (event === 'progress') {
          setPhase(data.phase);
          setProgress(data);
          if (data.phase === 'mapping_required') setPreview(data.preview);
        } else if (event === 'completed') {
          setPhase('completed');
          setProgress(data.totalRows != null ? { done: data.totalRows, total: data.totalRows } : data);
          unsubRef.current?.();
          unsubRef.current = null;
          setTimeout(() => navigate(data.redirectTo || '/connect/first-pulse'), 1200);
        } else if (event === 'failed') {
          setError(data.error || 'Import failed.');
          unsubRef.current?.();
          unsubRef.current = null;
        }
      });
    } catch (e) {
      if (e?.response?.status === 412) {
        setNeedsConsent(true);
      } else {
        setError(e?.response?.data?.error || 'Upload failed. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmMapping() {
    setBusy(true);
    try {
      if (Object.keys(overrideMap).length) {
        await submitMapping(importId, { orders: overrideMap });
      }
      await confirmImport(importId);
      setPreview(null);
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not confirm mapping.');
    } finally {
      setBusy(false);
    }
  }

  if (needsConsent) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10">
        <h1 className="text-2xl font-semibold">Please complete the agreement first</h1>
        <p className="mt-3 text-slate-600">Before importing, you need to accept the Data Processing Agreement.</p>
        <Link
          to="/connect/consent"
          className="inline-block mt-6 px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
        >
          Complete the agreement
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-10">
      <h1 className="text-3xl font-semibold">Bring your data in</h1>
      <p className="mt-2 text-slate-600">
        Export your data from your existing POS, then drop the file(s) here.
        We'll detect the format, show you a preview, and ingest in a few minutes.
      </p>

      <div className="mt-8">
        <UploadDropzone files={files} onFiles={(more) => setFiles([...files, ...more])} />
      </div>

      <div className="mt-6 flex justify-end gap-3">
        <button
          type="button"
          onClick={() => setFiles([])}
          disabled={busy || files.length === 0}
          className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 disabled:opacity-40"
        >
          Clear
        </button>
        <button
          type="button"
          onClick={handleStart}
          disabled={busy || files.length === 0}
          className="px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
        >
          Start import
        </button>
      </div>

      {error && (
        <div role="alert" className="mt-6 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-sm">
          {error}
        </div>
      )}

      {phase && (
        <div className="mt-8 p-4 rounded-xl bg-slate-50 border border-slate-200">
          <p className="font-medium text-slate-800">{PHASE_LABELS[phase] || phase}</p>
          {progress?.done != null && progress?.total != null && (
            <p className="text-sm text-slate-600 mt-1">{progress.done.toLocaleString()} of {progress.total.toLocaleString()} rows</p>
          )}
          {importId && phase !== 'completed' && (
            <button
              type="button"
              onClick={async () => { try { await cancelImport(importId); } catch {} }}
              className="mt-3 px-3 py-1 rounded-lg border border-slate-300 text-sm text-slate-700"
            >
              Cancel import
            </button>
          )}
        </div>
      )}

      {preview && (
        <MappingPreview
          preview={preview}
          onChange={setOverrideMap}
          onConfirm={handleConfirmMapping}
        />
      )}
    </div>
  );
}
