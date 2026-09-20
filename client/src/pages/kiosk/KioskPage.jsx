import { useEffect, useState, useCallback, useRef } from 'react';
import { kioskApi, loadKiosk, saveKiosk, clearKiosk, deviceId } from '../../api/hrKiosk';
import SelfieCapture from './SelfieCapture';

/** Known short/technical strings a server middleware can hand back verbatim —
 *  a rate limiter's own `message` config, or a bare 'Unauthorized'/'Forbidden'
 *  from an auth guard — none of which a kitchen worker at shift start can act
 *  on. Every other error string these two endpoints return is already a full
 *  sentence (see selfMark.controller.js, hrKiosk.controller.js) and passes
 *  through unchanged below. */
const ERROR_COPY = {
  too_many_requests: 'Too many attempts on this tablet — wait a minute and try again.',
  token_conflict: 'That code was already used by another tablet — ask your manager for a new one.',
  Unauthorized: 'This tablet is not paired — ask your manager to pair it again.',
  Forbidden: 'This tablet cannot do that here — ask your manager.',
};

function serverError(err, fallback) {
  const raw = err?.response?.data?.error;
  if (!raw) return fallback;
  return ERROR_COPY[raw] || raw;
}

/** Whether resending the SAME captured bytes could plausibly succeed. A
 *  network drop (no response at all) or a 5xx is a property of the UPLOAD and
 *  might not recur; an outlet mismatch, an unemployed staffId, a switched-off
 *  feature, or storage misconfiguration (selfMark.controller.js's 400/403/503
 *  paths) is a property of the ATTEMPT and would refuse the identical resend
 *  identically. 408 and 429 are the same "try later, not different bytes"
 *  shape as a timeout. */
function isRetryable(err) {
  const status = err?.response?.status;
  return !status || status >= 500 || status === 408 || status === 429;
}

/** An unattended counter tablet must not sit forever on a failed capture: the
 *  screen reads "<name> — marking in" with a live camera and (when retryable)
 *  a one-tap "Send again" wired to that person's id and an already-taken
 *  photo. Long enough to actually retry, short enough that a walked-away
 *  tablet drops the camera and returns to the roster on its own. */
const CAPTURE_ERROR_TIMEOUT_MS = 75_000;

/** getUserMedia is undefined on a non-secure origin — not merely failing, absent.
 *  The offline hub serves the dashboard from http://192.168.x.x, so a tablet
 *  failed over to the hub cannot self-mark at all. Say so plainly rather than
 *  letting the camera button do nothing. */
const secureEnough = () =>
  window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;

function getCoords() {
  // Never rejects. A location failure must not stop a mark — the person did
  // turn up, and the server flags a fixless mark rather than refusing it.
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    const done = (v) => resolve(v);
    navigator.geolocation.getCurrentPosition(
      (p) => done(p.coords),
      () => done(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    );
  });
}

export default function KioskPage() {
  const [kiosk, setKiosk] = useState(loadKiosk);
  const [code, setCode] = useState('');
  const [pairError, setPairError] = useState('');
  const [people, setPeople] = useState([]);
  const [rosterBlocked, setRosterBlocked] = useState(false);
  const [active, setActive] = useState(null);      // { staffId, name, kind }
  // The person who tapped their name but has not yet been shown, or has not
  // yet accepted, the consent notice. Holds the SAME shape as `active`: the
  // notice screen is a gate in front of the camera, and accepting hands this
  // straight over to `setActive`.
  const [pending, setPending] = useState(null);    // { staffId, name, kind }
  const [consentVersion, setConsentVersion] = useState('');
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentError, setConsentError] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [captureRetryable, setCaptureRetryable] = useState(true);
  // Monotonic re-arm signal for the timeout effect below. `captureError` is a
  // plain string, and React bails a `setState` that is Object.is-equal to the
  // current value — a second network drop or a second identical server
  // rejection produces the exact same fallback/mapped sentence, so setting
  // captureError to that SAME string would not, on its own, re-trigger the
  // effect. This is bumped on every failure regardless of the message text,
  // so an identical repeat failure still restarts the countdown.
  const [captureFailureToken, setCaptureFailureToken] = useState(0);
  // Guards a resolved submit() against painting over a screen that has since
  // moved on. Bumped on every path that resets `active` out from under a
  // possibly-in-flight request (the timeout below, and Cancel); submit()
  // captures the current value on entry and checks it again after every
  // await before touching any state. Cancel and the timeout are both
  // unreachable while a request is in flight today (Cancel is disabled by
  // `busy`, and the timeout is paused while `busy` — see below), so this is
  // deliberately belt-and-braces rather than a currently-live path: a
  // generation id was chosen over an AbortController because there is no
  // live "stop the network call" requirement yet — only a "don't let a
  // resolved stale response write state" one — and wiring abort through
  // kioskApi.selfMark's FormData/axios call for a path nothing can currently
  // reach would be scope beyond what this needs.
  const genRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!loadKiosk()) return;
    try {
      const data = await kioskApi.roster();
      setRosterBlocked(false);
      setPeople(data.people);
      // The notice version this server is on. Compared per person against
      // their own `consentAcceptedVersion` below — a bump re-prompts.
      setConsentVersion(data.consentVersion || '');
    } catch (err) {
      const status = err?.response?.status;
      // The roster is a route a paired kiosk always has a legitimate call to
      // make, so its 401 is unambiguous: this token is no longer paired (owner
      // revoked the tablet). Drop it and let the pairing form return, instead
      // of leaving the screen stuck behind a false "nobody is set up" message
      // forever — `clearKiosk` was written for exactly this and had nothing
      // calling it.
      if (status === 401) {
        clearKiosk();
        setKiosk(null);
        return;
      }
      // Self-marking switched off for this outlet (selfMark.controller.js) —
      // a distinct, sayable state, not an empty roster.
      if (status === 403) {
        setRosterBlocked(true);
        return;
      }
      // Anything else (network hiccup) — leave the last-known roster on
      // screen; the interval or the next open retries.
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh, kiosk]);
  useEffect(() => {
    const t = setInterval(refresh, 60_000);
    return () => clearInterval(t);
  }, [refresh]);

  // Bounds how long a failed capture keeps the tablet: see
  // CAPTURE_ERROR_TIMEOUT_MS above. Paused while `busy` — a person actively
  // retrying must not have the window run out from under them mid-upload,
  // and the countdown resuming only once `busy` goes back to false is what
  // gives every retry attempt the FULL window rather than whatever was left
  // over from the previous one. Re-arms on every new failure via
  // captureFailureToken (see its declaration above for why captureError
  // alone cannot be trusted to change). Disarmed the moment the failure
  // resolves — success and Cancel both clear captureError, which is still a
  // real dependency change (string -> '') even though a repeat failure's
  // string is not.
  useEffect(() => {
    if (!captureError || busy) return undefined;
    const t = setTimeout(() => {
      genRef.current += 1;
      setActive(null);
      setCaptureError('');
    }, CAPTURE_ERROR_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [captureError, busy, captureFailureToken]);

  async function pair(e) {
    e.preventDefault();
    setPairError('');
    try {
      const id = deviceId();
      const data = await kioskApi.claim(code.trim(), id, 'Counter tablet');
      const next = { ...data, deviceId: id };
      saveKiosk(next);
      setKiosk(next);
    } catch (err) {
      setPairError(serverError(err, 'That code did not work'));
    }
  }

  /**
   * A name was tapped. The consent notice (spec §8) stands between that tap
   * and the camera: nothing is captured until the person has been told what
   * is captured, why, how long it is kept and who sees it.
   *
   * A stored version that is not the CURRENT one counts as unconsented — that
   * is what makes a version bump re-prompt instead of riding on the old
   * acceptance. The server enforces the same comparison on the mark itself;
   * this is the screen that makes the enforcement reachable.
   */
  function startMark(person, kind) {
    const target = { staffId: person.staffId, name: person.name, kind };
    if (person.consentAcceptedVersion !== consentVersion || !consentVersion) {
      setConsentError('');
      setPending(target);
      return;
    }
    setActive(target);
  }

  async function acceptConsent() {
    setConsentBusy(true);
    setConsentError('');
    try {
      await kioskApi.acceptConsent({ staffId: pending.staffId, version: consentVersion });
      const target = pending;
      setPending(null);
      setActive(target);
      // So a second tap later in the same shift does not re-prompt: the
      // roster carries each person's accepted version.
      refresh();
    } catch (err) {
      setConsentError(serverError(err, 'Could not record that — try again'));
    } finally {
      setConsentBusy(false);
    }
  }

  async function submit(blob) {
    // Snapshot the generation this attempt belongs to. If the screen resets
    // (timeout or Cancel — see genRef's declaration above) before this
    // resolves, the mismatch below turns every remaining state write into a
    // no-op instead of a stale Result banner painting over whatever the next
    // person at the counter has already started.
    const gen = genRef.current;
    setBusy(true);
    try {
      const coords = await getCoords();
      const data = await kioskApi.selfMark({
        staffId: active.staffId, kind: active.kind, blob, coords, consentVersion,
      });
      if (genRef.current !== gen) return;
      setResult(data);
      setActive(null);
      setCaptureError('');
      setCaptureRetryable(true);
      refresh();
    } catch (err) {
      if (genRef.current !== gen) return;
      // Keep `active` set instead of bouncing back to the roster: a network
      // drop mid-upload is a shop-wifi reality, and SelfieCapture still holds
      // the captured blob, so it offers "Send again" on the SAME photo rather
      // than making the person re-tap their name and re-shoot — but only when
      // isRetryable says the same bytes could plausibly land next time, and
      // only for CAPTURE_ERROR_TIMEOUT_MS (see the effect above).
      setCaptureRetryable(isRetryable(err));
      setCaptureError(serverError(err, 'Could not save that — try again'));
      setCaptureFailureToken((n) => n + 1);
    } finally {
      // Also gen-guarded: an abandoned attempt's finally must not flip `busy`
      // back to false for whatever NEW attempt (a different person, a fresh
      // gen) may already be in flight by the time this one lands.
      if (genRef.current === gen) setBusy(false);
    }
  }

  if (!secureEnough()) {
    return (
      <Shell>
        <p className="text-lg text-slate-700">
          The camera is not available on this connection, so attendance cannot be
          marked here. Ask your manager to mark you in the Attendance register.
        </p>
      </Shell>
    );
  }

  if (!kiosk) {
    return (
      <Shell>
        <form onSubmit={pair} className="space-y-4">
          <h1 className="text-2xl font-semibold">Pair this tablet</h1>
          <p className="text-slate-600">Enter the 6-character code from the dashboard.</p>
          <input
            value={code} onChange={(e) => setCode(e.target.value.toUpperCase())}
            className="w-full rounded-lg border p-4 text-center text-3xl tracking-[0.3em] uppercase"
            maxLength={7} autoFocus
          />
          {pairError && <p className="text-red-600">{pairError}</p>}
          <button className="w-full rounded-lg bg-slate-900 p-4 text-lg text-white">Pair</button>
        </form>
      </Shell>
    );
  }

  // BEFORE the camera, never after. Rendered ahead of `active` so there is no
  // ordering in which SelfieCapture mounts for an unconsented person.
  if (pending) {
    return (
      <Shell>
        <ConsentNotice
          name={pending.name}
          busy={consentBusy}
          error={consentError}
          onAccept={acceptConsent}
          onDecline={() => { setPending(null); setConsentError(''); }}
        />
      </Shell>
    );
  }

  if (active) {
    return (
      <Shell>
        <SelfieCapture
          title={`${active.name} — marking ${active.kind === 'in' ? 'in' : 'out'}`}
          busy={busy}
          error={captureError}
          retryable={captureRetryable}
          onCancel={() => {
            genRef.current += 1;
            setActive(null);
            setCaptureError('');
            setCaptureRetryable(true);
          }}
          onCapture={submit}
        />
      </Shell>
    );
  }

  if (result) {
    return (
      <Shell>
        <Result result={result} onDone={() => setResult(null)} />
      </Shell>
    );
  }

  // Checked last, not first: this must not interrupt someone already mid
  // capture or reading a result banner if self-marking gets switched off in
  // the background between polls.
  if (rosterBlocked) {
    return (
      <Shell>
        <p className="text-lg text-slate-700">
          Self-marking is switched off for this restaurant. Ask your manager to
          mark attendance in the Attendance register.
        </p>
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="mb-6 text-2xl font-semibold">Tap your name</h1>
      {people.length === 0 && <p className="text-slate-600">Nobody is set up for attendance yet.</p>}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {people.map((p) => {
          const kind = p.markedIn && !p.markedOut ? 'out' : 'in';
          const done = p.markedIn && p.markedOut;
          return (
            <button
              key={p.staffId}
              disabled={done}
              onClick={() => startMark(p, kind)}
              className={`rounded-xl border p-6 text-left text-lg ${done ? 'opacity-40' : 'hover:bg-slate-50'}`}
            >
              <span className="block font-medium">{p.name}</span>
              <span className="text-sm text-slate-500">
                {done ? 'Done for today' : kind === 'out' ? 'Mark out' : 'Mark in'}
              </span>
            </button>
          );
        })}
      </div>
    </Shell>
  );
}

/**
 * The consent notice (spec §8, decision 22). Shown the first time a person
 * marks — and again whenever the wording is bumped — BEFORE the camera opens.
 *
 * It must say four things, and each sentence below is one of them: what is
 * captured, why, how long it is kept, and who sees it. Declining marks
 * nothing at all; the manager marks that person in project A's register
 * instead, which is why the decline button says what to do next rather than
 * just closing the screen.
 */
function ConsentNotice({ name, busy, error, onAccept, onDecline }) {
  return (
    <div>
      <h1 className="text-2xl font-semibold">{name} — before you mark</h1>
      <div className="mt-4 space-y-3 text-lg leading-relaxed text-slate-700">
        <p>
          <span className="font-medium">What is taken:</span> one photo of you from this
          tablet&apos;s camera, and this tablet&apos;s location, each time you mark in or out.
        </p>
        <p>
          <span className="font-medium">Why:</span> so your attendance can be trusted without
          a manager standing here to watch it. It protects your record as much as the
          restaurant&apos;s.
        </p>
        <p>
          <span className="font-medium">How long it is kept:</span> photos are deleted after
          90 days. The attendance record itself — the time and whether it counted — is kept
          as part of your work history.
        </p>
        <p>
          <span className="font-medium">Who sees it:</span> only this restaurant&apos;s owner
          and managers, on their attendance screen. It is not shared with anyone else.
        </p>
        <p className="text-base text-slate-500">
          If you would rather not, tap &ldquo;No thanks&rdquo; — nothing is taken and nothing is
          recorded. Ask your manager to mark you in the register instead.
        </p>
      </div>

      {error && <p className="mt-4 text-red-600">{error}</p>}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          disabled={busy}
          onClick={onAccept}
          className="rounded-lg bg-slate-900 px-6 py-4 text-lg text-white disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'I agree — open the camera'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onDecline}
          className="rounded-lg border border-slate-300 px-6 py-4 text-lg text-slate-700 disabled:opacity-50"
        >
          No thanks
        </button>
      </div>
    </div>
  );
}

function Shell({ children }) {
  return (
    <div className="min-h-screen bg-white p-6">
      <div className="mx-auto max-w-3xl">{children}</div>
    </div>
  );
}

function Result({ result, onDone }) {
  useEffect(() => {
    const t = setTimeout(onDone, 5000);
    return () => clearTimeout(t);
  }, [onDone]);

  if (!result.accepted) {
    // The server DID write an AttendanceMark for this attempt (accepted:
    // false) — it is on the record for the owner's review screen (Task 9),
    // just not counted as attendance. Saying only "too far" would read the
    // same as a request that never reached the server at all — hence its own
    // wording and its own (amber, not red) tone, distinct from a hard submit
    // failure (SelfieCapture's own red banner) where nothing was saved.
    const away = result.distanceMeters != null ? `about ${Math.round(result.distanceMeters)} m` : 'too far';
    return (
      <Banner
        tone="amber" title="Recorded — not marked"
        body={`You are ${away} from the restaurant, so this was not counted as attendance. Your manager will see the attempt. Mark in when you get here, or ask your manager.`}
        onDone={onDone}
      />
    );
  }
  // Accepted by the fence, but the register REFUSED it. Saying "Saved." here
  // would tell the person their attendance is recorded while the document
  // payroll reads has no record of it — see applyMarkToRegister's return
  // values. A locked-day tap also consumes this person's first-in slot
  // (selfMarkRegister.service.js's module note), so the gap can outlive the
  // day: being honest about it is what gets a manager asked in time.
  if (result.register && result.register.applied === false) {
    return (
      <Banner
        tone="amber"
        title="Recorded — ask your manager"
        body={REGISTER_UNAPPLIED_COPY[result.register.reason] || REGISTER_UNAPPLIED_COPY.default}
        onDone={onDone}
      />
    );
  }
  return (
    <Banner
      tone="green"
      title={`Marked ${result.kind === 'in' ? 'in' : 'out'}`}
      body={result.verdict === 'no_location'
        ? 'Saved. Location was unavailable, so your manager will see a note.'
        : 'Saved.'}
      onDone={onDone}
    />
  );
}

/** An accepted mark whose write-through into the register did not apply
 *  (applyMarkToRegister's `{ applied: false, reason }`). The mark IS on the
 *  record and the owner will see it in the review tab, but the attendance
 *  register — the thing pay is calculated from — was not touched, so the
 *  screen must not read "Saved." */
const REGISTER_UNAPPLIED_COPY = {
  locked: 'Your photo and time are on the record, but today\'s attendance is already closed, so this was not added to the register. Ask your manager to add it.',
  already_marked_in: 'Your photo and time are on the record. You were already marked in today, so your first arrival time stands — the register was not changed.',
  default: 'Your photo and time are on the record, but this could not be added to the attendance register. Tell your manager.',
};

function Banner({ tone, title, body, onDone }) {
  const bg = tone === 'green' ? 'bg-green-50 border-green-300'
    : tone === 'amber' ? 'bg-amber-50 border-amber-300'
    : 'bg-red-50 border-red-300';
  return (
    <div className={`rounded-xl border p-8 ${bg}`}>
      <h2 className="text-2xl font-semibold">{title}</h2>
      <p className="mt-2 text-lg text-slate-700">{body}</p>
      <button onClick={onDone} className="mt-6 rounded-lg bg-slate-900 px-6 py-3 text-white">Done</button>
    </div>
  );
}
