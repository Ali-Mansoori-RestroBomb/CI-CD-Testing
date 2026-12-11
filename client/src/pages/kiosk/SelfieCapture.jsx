import { useEffect, useRef, useState } from 'react';

/** 640x480 is ample for a photo a human glances at. At quality 0.7 that is
 *  roughly 40KB, so a 20-person store generates about 24MB a month before the
 *  90-day purge reclaims it. */
const WIDTH = 640;
const HEIGHT = 480;
const QUALITY = 0.7;

/**
 * Live camera capture. THERE IS NO FILE INPUT IN THIS COMPONENT — not hidden,
 * not disabled, absent.
 *
 * `<input type="file" accept="image/*" capture="user">` looks like the cheap
 * way to do this and is not: `capture` is only a HINT. Most Android browsers
 * still offer the gallery beside the camera, and on a desktop it degrades to a
 * plain file dialog. Anything a person can point at a saved photo does not meet
 * "a live selfie", so the only path here is getUserMedia.
 *
 * `error`, if set, is a submit failure from the PAGE (e.g. the upload dropped
 * mid-flight on shop wifi) — distinct from `camError` below, which is this
 * component's own getUserMedia failure. When `error` is set the last captured
 * blob is still held in `lastBlobRef` (the stream was never torn down, because
 * the page deliberately keeps this component mounted on a submit failure).
 *
 * `retryable` (default true) says whether resending THOSE SAME BYTES could
 * plausibly succeed. A network drop or a 5xx might; an outlet mismatch, an
 * unemployed staffId, or a switched-off feature will refuse the identical
 * resend identically, so "Send again" is withheld for those — the only
 * forward move is Cancel. The page (KioskPage.jsx) also bounds how long it
 * leaves this screen up on any failure: an unattended tablet with a live
 * camera and a one-tap resend wired to someone else's id is exactly the
 * mistake this component exists to prevent.
 */
export default function SelfieCapture({ title, busy, error, retryable = true, facingMode = 'user', onCapture, onCancel }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const lastBlobRef = useRef(null);
  const [camError, setCamError] = useState('');
  const [ready, setReady] = useState(false);
  // Guards the gap between a tap and toBlob's async callback — canvas
  // encoding is not instant on a modest tablet, and `busy` only flips once
  // onCapture -> the page's submit() -> setBusy(true) has actually rendered.
  // Without this, a second tap in that gap fires a second capture, a second
  // upload, and a second AttendanceMark for the same person.
  const [shooting, setShooting] = useState(false);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode, width: { ideal: WIDTH }, height: { ideal: HEIGHT } },
          audio: false,
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setReady(true);
        }
      } catch (err) {
        setCamError(
          err?.name === 'NotAllowedError'
            ? 'Camera permission was refused. Attendance cannot be marked here — ask your manager to mark you.'
            : err?.name === 'NotReadableError'
              ? 'The camera is already in use by another app. Close it and try again, or ask your manager to mark you.'
              : 'No camera is available on this device. Ask your manager to mark you.',
        );
      }
    })();

    return () => {
      cancelled = true;
      // Releasing every track matters: a stream left open holds the camera and
      // the next person gets a black frame (NotReadableError on the next tap).
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  function capture() {
    if (shooting) return;
    const video = videoRef.current;
    if (!video) return;
    setShooting(true);

    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Letterbox, don't stretch: `width`/`height` in the getUserMedia
    // constraints above are hints, not guarantees, and a tablet's front
    // camera commonly delivers 16:9. Squashing that into this 4:3 canvas
    // visibly distorts the one thing this photo exists to show — the face of
    // the person who stood here.
    const vw = video.videoWidth || WIDTH;
    const vh = video.videoHeight || HEIGHT;
    const scale = Math.min(WIDTH / vw, HEIGHT / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const dx = (WIDTH - dw) / 2;
    const dy = (HEIGHT - dh) / 2;
    ctx.drawImage(video, 0, 0, vw, vh, dx, dy, dw, dh);

    canvas.toBlob((blob) => {
      setShooting(false);
      if (!blob) return;
      lastBlobRef.current = blob;
      onCapture(blob);
    }, 'image/jpeg', QUALITY);
  }

  function sendAgain() {
    if (lastBlobRef.current) onCapture(lastBlobRef.current);
  }

  if (camError) {
    return (
      <div className="rounded-xl border border-red-300 bg-red-50 p-8">
        <p className="text-lg text-slate-800">{camError}</p>
        <button onClick={onCancel} className="mt-6 rounded-lg bg-slate-900 px-6 py-3 text-white">Back</button>
      </div>
    );
  }

  const canResend = !!error && retryable && !!lastBlobRef.current;
  // A submit failed and resending the SAME bytes cannot help (an outlet
  // mismatch, an unemployed staffId, a switched-off feature) — no capture
  // control at all, just an exit.
  const terminal = !!error && !retryable;

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
      {!ready && !error && (
        <p className="mb-2 text-slate-600">Starting the camera — allow it if you are asked.</p>
      )}
      <video
        ref={videoRef} playsInline muted
        // Mirrored so the preview behaves like a mirror; the captured frame is
        // drawn from the unmirrored video, which is what we want to store.
        // Dimmed once there is an error: the feed is still live, but nothing
        // below the video is acting on what it currently shows any more —
        // "Send again" resends the frame already taken, not this one.
        className={`w-full max-w-md rounded-xl bg-black [transform:scaleX(-1)] ${error ? 'opacity-40' : ''}`}
      />
      {error && (
        <p className="mt-4 rounded-lg border border-red-300 bg-red-50 p-4 text-slate-800">
          {error}{canResend ? ' This will resend the photo already taken above.' : ''}
        </p>
      )}
      <div className="mt-6 flex gap-4">
        {!terminal && (
          canResend ? (
            <button
              onClick={sendAgain} disabled={busy}
              className="flex-1 rounded-lg bg-slate-900 p-4 text-lg text-white disabled:opacity-40"
            >
              {busy ? 'Sending…' : 'Send again'}
            </button>
          ) : (
            <button
              onClick={capture} disabled={!ready || busy || shooting}
              className="flex-1 rounded-lg bg-slate-900 p-4 text-lg text-white disabled:opacity-40"
            >
              {busy ? 'Saving…' : 'Take photo'}
            </button>
          )
        )}
        <button
          onClick={onCancel} disabled={busy}
          className={`rounded-lg border px-6 py-4 text-lg ${terminal ? 'flex-1' : ''}`}
        >
          {terminal ? 'Back' : 'Cancel'}
        </button>
      </div>
    </div>
  );
}
