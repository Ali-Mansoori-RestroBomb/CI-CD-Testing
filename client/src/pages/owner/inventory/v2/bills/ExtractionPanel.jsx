/** Reading state of an uploaded bill (spec §7). Rendered by BillSheet above the form. */
export default function ExtractionPanel({ bill, extractionEnabled, onRead, onManual, busy, stalled }) {
  if (!bill) return null;
  const { status, source, files = [], extraction = {} } = bill;
  if (status === 'extracting') {
    return (
      <p className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800" aria-live="polite">
        {stalled ? 'Still reading — check back in a minute.' : 'Reading the bill… this takes up to a minute.'}
      </p>
    );
  }
  if (status === 'failed') {
    return (
      <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
        <p>{extraction.error || 'The bill could not be read.'}</p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {extractionEnabled && (extraction.attempts || 0) < 3 && (
            <button type="button" disabled={busy} onClick={onRead} className="min-h-[44px] rounded-lg border border-red-300 bg-white">Try again</button>
          )}
          <button type="button" disabled={busy} onClick={onManual} className="min-h-[44px] rounded-lg border border-slate-300 bg-white">Enter by hand</button>
        </div>
      </div>
    );
  }
  if (status === 'draft' && source === 'upload' && extractionEnabled) {
    return files.length ? (
      <button type="button" disabled={busy} onClick={onRead} className="mb-3 min-h-[44px] w-full rounded-lg bg-sky-700 text-sm font-medium text-white">Read bill</button>
    ) : <p className="mb-3 text-sm text-slate-600">Take a photo of the bill (one photo per page), then tap Read bill.</p>;
  }
  if (status === 'review' && extraction.warnings?.length) {
    return (
      <ul className="mb-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
        {extraction.warnings.map((w, i) => <li key={`${i}-${w}`}>{w}</li>)}
      </ul>
    );
  }
  return null;
}
