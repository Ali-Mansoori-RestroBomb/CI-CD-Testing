import { useState } from 'react';
import { staffApp, serverError } from '../../../api/staffApp.js';
import { getLocation } from '../../../services/nativeBridge.js';
import SelfieCapture from '../../kiosk/SelfieCapture';
import { refusalCopy } from '../markCopy.js';

/**
 * A manager marks someone whose phone is dead. The reason comes FIRST — the camera does not open
 * until it is written, because it ends up on the mark and the register. The photo is of the person in
 * front of the manager (rear camera); the location is the manager's own phone.
 */
export default function MarkForSomeone({ person, kind, onDone, onCancel }) {
  const [reason, setReason] = useState('');
  const [phase, setPhase] = useState('reason'); // 'reason' | 'camera'
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function next(e) {
    e.preventDefault();
    if (reason.trim().length < 3) { setError('Say why you are marking for them (at least 3 characters)'); return; }
    setError('');
    setPhase('camera');
  }

  async function submit(blob) {
    setBusy(true); setError('');
    // No fix still posts: the server records the attempt as `no_location` and refuses it.
    let loc = null;
    try { loc = await getLocation(); } catch { /* recorded server-side as no_location */ }
    try {
      const result = await staffApp.team.mark({ staffId: person.staffId, kind, reason: reason.trim(), blob, loc });
      onDone({ accepted: !!result.accepted, message: refusalCopy(result) || '' });
    } catch (err) {
      setError(serverError(err, 'Could not save that — try again'));
    } finally {
      setBusy(false);
    }
  }

  if (phase === 'camera') {
    return (
      <SelfieCapture
        title={`Marking ${person.name} ${kind === 'in' ? 'in' : 'out'}`} facingMode="environment"
        busy={busy} error={error} onCapture={submit} onCancel={onCancel}
      />
    );
  }
  return (
    <form onSubmit={next} className="space-y-3 rounded-xl bg-white p-4 shadow-sm">
      <p className="font-medium text-slate-900">Mark {person.name} {kind === 'in' ? 'in' : 'out'}</p>
      <label className="block text-sm">Reason
        <input aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200}
          placeholder="For example: phone is dead" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
      </label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={onCancel} className="rounded-lg bg-slate-100 py-3 text-slate-700">Cancel</button>
        <button type="submit" className="rounded-lg bg-slate-900 py-3 text-white">Open camera</button>
      </div>
    </form>
  );
}
