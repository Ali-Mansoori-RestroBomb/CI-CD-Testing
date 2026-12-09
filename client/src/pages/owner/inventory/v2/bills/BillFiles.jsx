import { useId, useRef } from 'react';

/** Photos/PDFs on a bill. Camera input for phones, file input for PDFs and gallery. */
export default function BillFiles({ files = [], onAdd, onRemove, readOnly = false, busy = false }) {
  const baseId = useId();
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const pick = (e) => {
    const f = e.target.files?.[0];
    e.target.value = ''; // the same file can be picked again
    if (f) onAdd(f);
  };
  return (
    <div className="mt-3">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Bill photo or PDF</p>
      <ul className="mt-1 space-y-1">
        {files.map((f, i) => (
          <li key={`${i}-${f.url}`} className="flex items-center justify-between text-sm">
            <a href={f.url} target="_blank" rel="noreferrer" className="truncate text-sky-700 underline">{f.name || `File ${i + 1}`}</a>
            {!readOnly && (
              <button type="button" onClick={() => onRemove(i)} aria-label={`Remove ${f.name || `file ${i + 1}`}`}
                      className="ml-2 min-h-[44px] px-2 text-xs text-red-600">Remove</button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <div className="mt-2 flex gap-2">
          <input ref={cameraRef} id={`${baseId}-camera`} type="file" accept="image/*" capture="environment"
                 aria-label="Bill photo: take photo" className="sr-only" tabIndex={-1} onChange={pick} />
          <input ref={fileRef} id={`${baseId}-file`} type="file" accept="image/jpeg,image/png,image/webp,application/pdf"
                 aria-label="Bill photo: choose file" className="sr-only" tabIndex={-1} onChange={pick} />
          <button type="button" disabled={busy} onClick={() => cameraRef.current?.click()}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 text-sm">Take photo</button>
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}
                  className="min-h-[44px] flex-1 rounded-lg border border-slate-300 text-sm">Choose file</button>
        </div>
      )}
    </div>
  );
}
