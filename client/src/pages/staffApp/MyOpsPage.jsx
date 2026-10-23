import { useCallback, useEffect, useState } from 'react';
import { staffApp, loadSession, serverError } from '../../api/staffApp.js';
import { tickOpsEntry, uploadOpsPhoto, submitOpsTask } from '../../api/ops.js';
import SelfieCapture from '../kiosk/SelfieCapture';
import { useStaffSession } from './StaffSessionContext.js';

/**
 * The tick / submit endpoints are the dashboard's own (api/ops.js); only the
 * list of what is mine comes from /staff-app/ops/today. Photo proof is taken
 * with the live camera (SelfieCapture) — this app has no file picker anywhere.
 */
const asFile = (blob) => new File([blob], 'proof.jpg', { type: 'image/jpeg' });
const DONE_STATES = ['submitted', 'accepted'];

export default function MyOpsPage() {
  const { me } = useStaffSession();
  const rid = loadSession()?.restaurantId;
  const [data, setData] = useState(null);
  const [score, setScore] = useState(null);
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(null); // { kind: 'entry'|'task', item }
  const [notes, setNotes] = useState({});
  const [busyKey, setBusyKey] = useState('');

  const load = useCallback(async () => {
    try {
      const [d, s] = await Promise.all([staffApp.opsToday(), staffApp.opsScore(30).catch(() => null)]);
      setData(d); setScore(s); setError('');
    } catch (err) { setError(serverError(err, 'Could not load your tasks')); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function finish(key, fn) {
    setBusyKey(key); setError('');
    try { await fn(); await load(); } catch (err) { setError(serverError(err, 'Could not save that — try again')); } finally { setBusyKey(''); }
  }

  const tick = (e, body = {}) => finish(`e${e.taskId}`, () => tickOpsEntry(rid, e.runId, e.taskId, body));
  const submitTask = (t, body = {}) => finish(`t${t._id}`, () => submitOpsTask(rid, t._id, body));

  async function onPhoto(blob) {
    const { kind, item } = camera;
    setCamera(null);
    const upload = async () => ({ photoUrls: [(await uploadOpsPhoto(rid, asFile(blob))).url] });
    if (kind === 'entry') await finish(`e${item.taskId}`, async () => tickOpsEntry(rid, item.runId, item.taskId, await upload()));
    else await finish(`t${item._id}`, async () => submitOpsTask(rid, item._id, { note: (notes[item._id] || '').trim(), ...(await upload()) }));
  }

  if (camera) {
    return (
      <div className="p-4">
        <SelfieCapture title="Take the proof photo" busy={false} onCapture={onPhoto} onCancel={() => setCamera(null)} />
      </div>
    );
  }
  if (!data) return <p className="p-6 text-slate-500">{error || 'Loading…'}</p>;

  const noteField = (id) => (
    <input
      aria-label="Note" value={notes[id] || ''} onChange={(ev) => setNotes({ ...notes, [id]: ev.target.value })}
      className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2"
    />
  );

  return (
    <div className="space-y-4 p-4">
      {score && (
        <section className="rounded-xl bg-white p-4 shadow-sm">
          <p className="text-sm text-slate-500">Last 30 days</p>
          <p className="text-lg font-semibold text-slate-900">{score.rate == null ? 'No score yet' : `${score.rate}% done on time`}</p>
          <p className="text-sm text-slate-600">{score.done} done, {score.late} late, {score.missed} missed, {score.sentBack} sent back</p>
        </section>
      )}
      {error && <p role="alert" className="text-red-600">{error}</p>}

      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Checklist</h2>
      {data.checklist.length === 0 && <p className="text-slate-600">Nothing on your checklist today.</p>}
      {data.checklist.map((e) => (
        <div key={`${e.runId}-${e.taskId}`} className="rounded-xl bg-white p-4 shadow-sm">
          <p className={e.done ? 'text-slate-400 line-through' : 'font-medium text-slate-900'}>{e.label}</p>
          <p className="text-xs text-slate-500">{[e.category, e.dueBy && `by ${e.dueBy}`].filter(Boolean).join(' · ')}</p>
          {!e.done && e.requiresNote && noteField(`e${e.taskId}`)}
          {!e.done && (
            <button
              type="button" disabled={busyKey === `e${e.taskId}`}
              onClick={() => (e.requiresPhoto ? setCamera({ kind: 'entry', item: e })
                : tick(e, e.requiresNote ? { note: (notes[`e${e.taskId}`] || '').trim() } : {}))}
              className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-white disabled:opacity-50"
            >
              {e.requiresPhoto ? 'Take photo and mark done' : 'Mark done'}
            </button>
          )}
        </div>
      ))}

      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Tasks</h2>
      {data.tasks.length === 0 && <p className="text-slate-600">No tasks for you today.</p>}
      {data.tasks.map((t) => (
        <div key={t._id} className="rounded-xl bg-white p-4 shadow-sm">
          <p className="font-medium text-slate-900">{t.title}</p>
          {t.details && <p className="text-sm text-slate-600">{t.details}</p>}
          <p className="text-xs text-slate-500">{t.dueTime ? `Due ${t.dueTime} · ` : ''}{t.status}</p>
          {t.status === 'flagged' && t.flagReason && <p className="mt-1 text-sm text-red-700">Sent back: {t.flagReason}</p>}
          {!DONE_STATES.includes(t.status) && t.proof === 'note' && noteField(t._id)}
          {!DONE_STATES.includes(t.status) && (
            <button
              type="button" disabled={busyKey === `t${t._id}`}
              onClick={() => (t.proof === 'photo' ? setCamera({ kind: 'task', item: t })
                : submitTask(t, t.proof === 'note' ? { note: (notes[t._id] || '').trim() } : {}))}
              className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-white disabled:opacity-50"
            >
              {t.proof === 'photo' ? 'Take photo and hand in' : 'Hand in'}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
