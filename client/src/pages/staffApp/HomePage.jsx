import { useCallback, useEffect, useState } from 'react';
import { staffApp, serverError } from '../../api/staffApp.js';
import { getLocation } from '../../services/nativeBridge.js';
import SelfieCapture from '../kiosk/SelfieCapture';
import AppConsentNotice from './AppConsentNotice.jsx';
import { useStaffSession } from './StaffSessionContext.js';
import NotSwitchedOn from './NotSwitchedOn.jsx';

/** The one sentence a refused or flagged mark gets. Null for an accepted one. */
function refusalCopy(result) {
  if (result.accepted) return null;
  if (result.verdict === 'mock_location') return 'Fake location apps are not allowed';
  if (result.verdict === 'no_location') return 'Turn on location and try again';
  if (result.verdict === 'outside_fence') {
    return `You're ${Math.round(result.distanceMeters)} m from the shop — marks only work at the shop`;
  }
  return 'That mark was not counted';
}

function timingLine(today) {
  const t = today.timing || {};
  if (today.inTime) {
    const late = t.onTimeIn || !t.lateMinutes ? 'On time' : `${t.lateMinutes} min late`;
    return `In at ${today.inTime} — ${late}`;
  }
  return null;
}

export default function HomePage() {
  const { me } = useStaffSession();
  const [today, setToday] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [step, setStep] = useState(null); // null | { kind, phase: 'consent' | 'camera', version }
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [captureError, setCaptureError] = useState('');

  const refresh = useCallback(async () => {
    try { setToday(await staffApp.today()); setLoadError(''); } catch (err) { setLoadError(serverError(err, 'Could not load today')); }
  }, []);
  useEffect(() => { if (me.sections?.hr) refresh(); }, [me.sections?.hr, refresh]);

  if (!me.sections?.hr) return <NotSwitchedOn />;

  async function start(kind) {
    setMessage('');
    setBusy(true);
    try {
      const c = await staffApp.consent();
      // Same rule as the kiosk: anything but the CURRENT version is unconsented.
      const stale = !c.consentVersion || c.acceptedVersion !== c.consentVersion;
      setStep({ kind, phase: stale ? 'consent' : 'camera', version: c.consentVersion });
    } catch (err) {
      setMessage(serverError(err, 'Could not start — try again'));
    } finally {
      setBusy(false);
    }
  }

  async function accept() {
    setBusy(true);
    try {
      await staffApp.acceptConsent(step.version);
      setStep({ ...step, phase: 'camera' });
      setCaptureError('');
    } catch (err) {
      setCaptureError(serverError(err, 'Could not record that — try again'));
    } finally {
      setBusy(false);
    }
  }

  async function submit(blob) {
    setBusy(true);
    setCaptureError('');
    // No fix still posts, with no coordinates: the server records the attempt as
    // `no_location` (and refuses it), which is the evidence a blocked attempt leaves.
    let loc = null;
    try { loc = await getLocation(); } catch { /* recorded server-side as no_location */ }
    try {
      // A mock fix is posted anyway: the server keeps the attempt as evidence and refuses it.
      const result = await staffApp.mark({ kind: step.kind, blob, loc, consentVersion: step.version });
      setStep(null);
      setMessage(refusalCopy(result) || '');
      if (result.accepted) await refresh();
    } catch (err) {
      setCaptureError(serverError(err, 'Could not save that — try again'));
    } finally {
      setBusy(false);
    }
  }

  if (step?.phase === 'consent') {
    return (
      <div className="p-4">
        <AppConsentNotice name={me.name || 'You'} busy={busy} error={captureError} onAccept={accept} onDecline={() => setStep(null)} />
      </div>
    );
  }
  if (step?.phase === 'camera') {
    return (
      <div className="p-4">
        <SelfieCapture
          title={`Marking ${step.kind === 'in' ? 'in' : 'out'}`}
          busy={busy} error={captureError} onCapture={submit} onCancel={() => { setStep(null); setCaptureError(''); }}
        />
      </div>
    );
  }

  if (!today) return <p className="p-6 text-slate-500">{loadError || 'Loading…'}</p>;
  const can = today.canMark || {};
  const line = timingLine(today);
  return (
    <div className="space-y-4 p-4">
      <section className="rounded-xl bg-white p-5 shadow-sm">
        <p className="text-sm text-slate-500">{today.ymd}</p>
        {today.duty && <p className="mt-1 text-slate-700">Duty {today.duty.start}{today.duty.end ? ` to ${today.duty.end}` : ''}</p>}
        {line && <p className="mt-2 text-lg font-medium text-slate-900">{line}</p>}
        {today.outTime && <p className="text-slate-700">Out at {today.outTime}</p>}
        {today.onLeave && <p className="mt-2 text-slate-700">You are on leave today</p>}
      </section>

      {message && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-900">{message}</p>}

      {(can.in || can.out) ? (
        <button
          type="button" disabled={busy} onClick={() => start(can.in ? 'in' : 'out')}
          className="w-full rounded-xl bg-slate-900 py-5 text-xl font-semibold text-white disabled:opacity-50"
        >
          {can.in ? 'Mark in' : 'Mark out'}
        </button>
      ) : (
        can.reason && <p className="text-center text-slate-600">{can.reason}</p>
      )}
    </div>
  );
}
