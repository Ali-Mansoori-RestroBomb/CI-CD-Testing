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
export default function ConsentNotice({ name, busy, error, onAccept, onDecline }) {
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
