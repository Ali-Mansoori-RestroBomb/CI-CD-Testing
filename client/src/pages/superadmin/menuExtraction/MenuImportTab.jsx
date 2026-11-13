import { useCallback, useEffect, useState } from 'react';
import { listMenuExtractions } from '../../../api/superadminMenuExtraction.js';
import Alert from '../../../components/ui/Alert.jsx';
import UploadPanel from './UploadPanel.jsx';
import ReviewPanel from './ReviewPanel.jsx';

export default function MenuImportTab({ restaurantId }) {
  const [state, setState] = useState({ loading: true, enabled: true, jobs: [], error: false });
  const [jobId, setJobId] = useState(null);

  const load = useCallback(async () => {
    try {
      const { jobs } = await listMenuExtractions(restaurantId);
      setState({ loading: false, enabled: true, jobs: jobs || [], error: false });
    } catch (err) {
      const off = err.response?.status === 404;
      setState({ loading: false, enabled: !off, jobs: [], error: !off });
    }
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  if (state.loading) return <p className="text-sm text-gray-500">Loading…</p>;
  if (!state.enabled) return <p className="text-sm text-gray-500">Menu import from photos is not enabled on this server.</p>;
  if (jobId) return <ReviewPanel restaurantId={restaurantId} jobId={jobId} onBack={() => { setJobId(null); load(); }} />;

  return (
    <div className="space-y-4">
      {state.error && <Alert variant="error">Could not load past imports.</Alert>}
      <UploadPanel restaurantId={restaurantId} onUploaded={setJobId} />
      {state.jobs.length > 0 && (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white text-sm">
          {state.jobs.map((j) => (
            <li key={j.id}>
              <button type="button" onClick={() => setJobId(j.id)} className="flex w-full justify-between gap-3 px-4 py-2 text-left hover:bg-gray-50">
                <span>{new Date(j.createdAt).toLocaleString()} · {j.fileCount} file(s)</span>
                <span className="text-gray-500">{j.status}{j.created != null ? ` · ${j.created} created` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
