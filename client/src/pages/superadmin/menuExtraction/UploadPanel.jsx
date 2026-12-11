import { useState } from 'react';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { uploadMenuFiles } from '../../../api/superadminMenuExtraction.js';
import { checkImageResolution, MIN_SHORT_SIDE } from './imageCheck.js';

const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf';
const MAX_FILES = 10;

export default function UploadPanel({ restaurantId, onUploaded }) {
  const [files, setFiles] = useState([]);
  const [warnings, setWarnings] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function pick(e) {
    const chosen = [...e.target.files].slice(0, MAX_FILES);
    setFiles(chosen);
    setError(e.target.files.length > MAX_FILES ? `Only the first ${MAX_FILES} files will be uploaded` : '');
    const checks = await Promise.all(chosen.map(checkImageResolution));
    setWarnings(Object.fromEntries(chosen.map((f, i) => [f.name, checks[i]])));
  }

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const { id } = await uploadMenuFiles(restaurantId, files);
      setFiles([]);
      onUploaded(id);
    } catch (err) {
      setError(err.response?.data?.error || 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-gray-900">Import from photos</h3>
      <p className="mt-1 text-xs text-gray-500">Up to {MAX_FILES} photos or PDFs, 12 MB each. You review everything before it touches the menu.</p>
      <input type="file" multiple accept={ACCEPT} onChange={pick} className="mt-3 block w-full text-sm" aria-label="Menu files" />
      {files.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs">
          {files.map((f) => (
            <li key={f.name} className="flex justify-between gap-2">
              <span className="truncate">{f.name}</span>
              {warnings[f.name] && !warnings[f.name].ok && (
                <span className="shrink-0 text-amber-700">Low resolution ({warnings[f.name].shortSide}px &lt; {MIN_SHORT_SIDE}px) — may misread</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <Alert variant="error" className="mt-3">{error}</Alert>}
      <Button className="mt-3" disabled={!files.length || busy} onClick={submit}>{busy ? 'Uploading…' : 'Extract menu'}</Button>
    </div>
  );
}
