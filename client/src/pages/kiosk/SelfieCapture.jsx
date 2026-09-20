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
 * the page deliberately keeps this component mounted on a submit failure), so
 * "Send again" resends the exact bytes already taken rather than forcing a
 * fresh photo.
 */
export default function SelfieCapture({ title, busy, error, onCapture, onCancel }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const lastBlobRef = useRef(null);
  const [camError, setCamError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: WIDTH }, height: { ideal: HEIGHT } },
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
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    canvas.getContext('2d').drawImage(video, 0, 0, WIDTH, HEIGHT);
    canvas.toBlob((blob) => {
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

  const canResend = !!error && !!lastBlobRef.current;

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
      <video
        ref={videoRef} playsInline muted
        // Mirrored so the preview behaves like a mirror; the captured frame is
        // drawn from the unmirrored video, which is what we want to store.
        className="w-full max-w-md rounded-xl bg-black [transform:scaleX(-1)]"
      />
      {error && (
        <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-slate-800">{error}</p>
      )}
      <div className="mt-6 flex gap-4">
        {canResend ? (
          <button
            onClick={sendAgain} disabled={busy}
            className="flex-1 rounded-lg bg-slate-900 p-4 text-lg text-white disabled:opacity-40"
          >
            {busy ? 'Sending…' : 'Send again'}
          </button>
        ) : (
          <button
            onClick={capture} disabled={!ready || busy}
            className="flex-1 rounded-lg bg-slate-900 p-4 text-lg text-white disabled:opacity-40"
          >
            {busy ? 'Saving…' : 'Take photo'}
          </button>
        )}
        <button onClick={onCancel} disabled={busy} className="rounded-lg border px-6 py-4 text-lg">
          Cancel
        </button>
      </div>
    </div>
  );
}
