import { useRef, useState } from 'react';
import { recoverHub } from '../../../api/hub.js';

/**
 * The way back from a dead counter PC.
 *
 * The hub is the SOLE holder of every op punched on its own origin while the internet
 * was down — the tablets' own storage is per-origin, so they cannot see those ops once
 * they return to the cloud. If the machine dies before it drains, the shift's takings
 * exist in exactly one file on that machine: `oplog.jsonl`. This panel is how an owner
 * hands that file to the dashboard once the PC (or just its drive) is recovered.
 *
 * The upload goes through the same replay path as every other recovery route, so
 * uploading the same file twice is safe — a second attempt reports what the cloud
 * already had rather than creating a second set of orders.
 */
export default function HubRecovery() {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const pick = (e) => {
    setFile(e.target.files?.[0] || null);
    setResult(null);
    setError(null);
  };

  const upload = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await recoverHub(file);
      setResult(data);
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not recover the log');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-gray-200 p-4">
      <h4 className="text-sm font-semibold text-gray-900">Recover a dead hub&rsquo;s takings</h4>
      <p className="mt-1 text-sm text-gray-600">
        If the counter PC dies before it can drain, its orders exist only in one file on
        that machine — <code className="font-mono">oplog.jsonl</code>, in the print
        agent&rsquo;s data directory. Pull it off the drive and upload it here to bring
        the shift&rsquo;s takings back.
      </p>

      {error && (
        <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>
      )}

      {result && (
        <p className="mt-3 text-sm text-gray-700" role="status">
          Recovered {result.recovered} order{result.recovered === 1 ? '' : 's'}.
          {result.alreadyPresent > 0
            ? ` ${result.alreadyPresent} ${result.alreadyPresent === 1 ? 'was' : 'were'} already there — nothing was recovered twice.`
            : ''}
          {result.unreadable > 0
            ? ` ${result.unreadable} line${result.unreadable === 1 ? '' : 's'} in the file could not be read and ${result.unreadable === 1 ? 'was' : 'were'} skipped.`
            : ''}
          {result.failed > 0 ? ` ${result.failed} could not be applied.` : ''}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">
          <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
            <path d="M9 3a1 1 0 0 1 2 0v7.586l2.293-2.293a1 1 0 1 1 1.414 1.414l-4 4a1 1 0 0 1-1.414 0l-4-4a1 1 0 1 1 1.414-1.414L9 10.586V3Z" />
            <path d="M4 14a1 1 0 0 1 1 1v1a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-1a1 1 0 1 1 2 0v1a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-1a1 1 0 0 1 1-1Z" />
          </svg>
          {file ? file.name : 'Choose oplog.jsonl'}
          <input
            ref={inputRef}
            type="file"
            aria-label="oplog.jsonl file"
            accept=".jsonl,.json,.txt,text/plain,application/json"
            className="sr-only"
            onChange={pick}
          />
        </label>
        <button
          type="button"
          disabled={!file || busy}
          onClick={upload}
          className="shrink-0 rounded-md border border-gray-300 bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? 'Recovering…' : 'Recover'}
        </button>
      </div>
    </div>
  );
}
