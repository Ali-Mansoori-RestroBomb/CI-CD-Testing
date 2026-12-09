import { useRef, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import { fileToPrintableLogo, PRINTER_DOTS_58MM, PRINTER_DOTS_80MM } from '../../services/logoRaster.js';

/**
 * Upload + preview the bill logo.
 *
 * Shows the real 1-bit output, not the original image. Thermal printers cannot do
 * grey, so a colour or photographic logo dithers into mush — the owner needs to
 * see that here rather than discover it on a customer's receipt. The threshold
 * slider is the fix when it comes out too light or too heavy.
 *
 * The conversion happens in the browser (canvas decodes any format), so the exact
 * bytes previewed are the bytes stored and printed.
 */
export default function LogoUpload({ logoPrint, paperDots = PRINTER_DOTS_58MM, onSaved }) {
  const fileRef = useRef(null);
  const [pending, setPending] = useState(null);   // freshly converted, not yet saved
  const [threshold, setThreshold] = useState(128);
  const [lastFile, setLastFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const preview = pending?.dataUrl || logoPrint?.dataUrl || null;

  async function convert(file, th) {
    setError('');
    try {
      const out = await fileToPrintableLogo(file, { dots: paperDots, threshold: th });
      setPending(out);
    } catch (err) {
      setError(err.message || 'Could not read that image');
      setPending(null);
    }
  }

  const onPick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLastFile(file);
    await convert(file, threshold);
  };

  const onThreshold = async (v) => {
    setThreshold(v);
    if (lastFile) await convert(lastFile, v);
  };

  const save = async () => {
    if (!pending) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await axios.put('/restaurants/me/logo', pending);
      setPending(null);
      setLastFile(null);
      onSaved?.(data);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the logo');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await axios.put('/restaurants/me/logo', { dataUrl: null });
      setPending(null);
      setLastFile(null);
      onSaved?.(data);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not remove the logo');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-4">
        <div
          className="flex h-24 w-44 shrink-0 items-center justify-center rounded-lg border border-dashed border-gray-300 bg-white p-1"
          aria-label="Logo preview"
        >
          {preview ? (
            <img src={preview} alt="Bill logo preview" className="max-h-full max-w-full" />
          ) : (
            <span className="text-xs text-gray-400">No logo</span>
          )}
        </div>

        <div className="flex-1 space-y-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={onPick}
            className="block w-full text-sm text-gray-700 file:mr-3 file:rounded-md file:border-0 file:bg-gray-100 file:px-3 file:py-1.5 file:text-sm file:font-medium hover:file:bg-gray-200"
          />
          <p className="text-xs text-gray-500">
            Printed in black and white at {paperDots} dots wide. Bold, high-contrast
            artwork prints best — photographs and light greys come out muddy.
          </p>

          {pending && (
            <label className="block">
              <span className="text-xs font-medium text-gray-700">
                Darkness ({threshold})
              </span>
              <input
                type="range"
                min="40"
                max="220"
                value={threshold}
                aria-label="Darkness"
                onChange={(e) => onThreshold(Number(e.target.value))}
                className="w-full"
              />
            </label>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={!pending || busy}
          className="rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
        >
          {busy ? 'Saving…' : 'Save logo'}
        </button>
        {(logoPrint?.dataUrl || pending) && (
          <button
            type="button"
            onClick={remove}
            disabled={busy}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 disabled:opacity-40"
          >
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

export { PRINTER_DOTS_58MM, PRINTER_DOTS_80MM };
