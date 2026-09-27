import { useEffect, useId, useMemo, useRef } from 'react';

/** Most photos one task may carry. Mirrors MAX_ENTRY_PHOTOS in opsRun.controller.js. */
export const MAX_PHOTOS = 6;

function IconCamera() {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.66-.9l.82-1.2A2 2 0 0110.07 4h3.86a2 2 0 011.66.9l.82 1.2a2 2 0 001.66.9H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
      <circle cx="12" cy="13" r="3" />
    </svg>
  );
}

function IconFolder() {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
    </svg>
  );
}

function IconX() {
  return (
    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

/**
 * Proof-photo input for ops tasks (9T-24, 9T-25).
 *
 * Two buttons, because one file input cannot offer both reliably: "Take photo"
 * carries `capture="environment"`, which opens the back camera directly on a
 * phone; "Choose file" has no capture, so it opens the gallery/file picker.
 * Desktop browsers ignore `capture` and both open a file picker — harmless.
 *
 * Controlled: `files` is the list of picked File objects, `onChange` receives
 * the next list. Each thumbnail has a remove button, so a wrong photo can be
 * taken back before the task is marked done.
 */
export default function PhotoPicker({ files = [], onChange, max = MAX_PHOTOS, label = 'Photo', disabled = false }) {
  const baseId = useId();
  const cameraRef = useRef(null);
  const fileRef = useRef(null);

  const previews = useMemo(
    () => files.map((f) => {
      try { return URL.createObjectURL(f); } catch { return ''; }
    }),
    [files],
  );
  useEffect(() => () => {
    previews.forEach((u) => { if (u) { try { URL.revokeObjectURL(u); } catch { /* ignore */ } } });
  }, [previews]);

  const full = files.length >= max;

  const add = (e) => {
    const picked = Array.from(e.target.files || []);
    // Reset so picking the same file again (after removing it) still fires.
    e.target.value = '';
    if (!picked.length) return;
    onChange([...files, ...picked].slice(0, max));
  };
  const removeAt = (i) => onChange(files.filter((_, j) => j !== i));

  const btn = 'inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50';

  return (
    <div>
      <p className="block text-xs font-medium text-gray-600">{label}{max > 1 ? ` (up to ${max})` : ''}</p>
      <div className="mt-1 flex flex-wrap gap-2">
        <button type="button" className={btn} disabled={disabled || full} onClick={() => cameraRef.current?.click()}>
          <IconCamera /> Take photo
        </button>
        <button type="button" className={btn} disabled={disabled || full} onClick={() => fileRef.current?.click()}>
          <IconFolder /> Choose file
        </button>
        <input
          ref={cameraRef}
          id={`${baseId}-camera`}
          type="file"
          accept="image/*"
          capture="environment"
          aria-label={`${label}: take photo`}
          className="sr-only"
          tabIndex={-1}
          onChange={add}
        />
        <input
          ref={fileRef}
          id={`${baseId}-file`}
          type="file"
          accept="image/*"
          multiple
          aria-label={`${label}: choose file`}
          className="sr-only"
          tabIndex={-1}
          onChange={add}
        />
      </div>
      {files.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="relative">
              {previews[i] ? (
                <img src={previews[i]} alt={`Selected photo ${i + 1}`} className="h-16 w-16 rounded-lg border border-gray-200 object-cover" />
              ) : (
                <div className="flex h-16 w-16 items-center justify-center rounded-lg border border-gray-200 text-[10px] text-gray-500">{f.name}</div>
              )}
              <button
                type="button"
                onClick={() => removeAt(i)}
                disabled={disabled}
                aria-label={`Remove photo ${i + 1}`}
                className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-gray-800 text-white shadow hover:bg-gray-900"
              >
                <IconX />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
