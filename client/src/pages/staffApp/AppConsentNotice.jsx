/**
 * The phone app's own consent notice (R21). Deliberately NOT the kiosk's
 * ConsentNotice: that one speaks of a shared tablet and a manager marking you
 * in the register. This one is about this phone, and it is recorded under its
 * own version (APP_CONSENT_VERSION on the server), so accepting one never
 * stands in for the other.
 */
export default function AppConsentNotice({ name, busy, error, onAccept, onDecline }) {
  return (
    <div>
      <h1 className="text-2xl font-semibold">{name}, before you mark</h1>
      <div className="mt-4 space-y-3 text-base leading-relaxed text-slate-700">
        <p>
          <span className="font-medium">What is taken:</span> each time you mark in or out, the app
          takes a photo with this phone&apos;s camera and reads this phone&apos;s location.
        </p>
        <p>
          <span className="font-medium">Distance:</span> how far you are from the shop is worked out
          and recorded with the mark.
        </p>
        <p>
          <span className="font-medium">Away from the shop:</span> a mark made away from the shop is
          refused, but the attempt is kept: the photo, the location and the distance.
        </p>
        <p>
          <span className="font-medium">How long it is kept:</span> photos are deleted after 90 days.
          The attendance record itself stays.
        </p>
        <p>
          <span className="font-medium">Who sees it:</span> your manager and the owner of this
          restaurant. Nobody else.
        </p>
      </div>
      {error && <p className="mt-4 text-red-600">{error}</p>}
      <div className="mt-6 flex flex-col gap-3">
        <button type="button" disabled={busy} onClick={onAccept} className="rounded-lg bg-slate-900 px-6 py-4 text-lg text-white disabled:opacity-50">
          {busy ? 'Saving…' : 'Accept'}
        </button>
        <button type="button" disabled={busy} onClick={onDecline} className="rounded-lg border border-slate-300 px-6 py-4 text-lg text-slate-700 disabled:opacity-50">
          Not now
        </button>
      </div>
    </div>
  );
}
