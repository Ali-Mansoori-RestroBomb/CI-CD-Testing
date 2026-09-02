// client/src/components/sling/VoiceEnrollPanel.jsx
// Per-staff voice enrolment for the Sling biometric gate. Whoever is signed in
// records THEIR OWN voiceprint — a chef who cannot enrol cannot be told apart
// from a customer at the counter, which is the entire job of the L2 gate. Records ENROLL_TARGET "Suno Chotu"
// clips, embeds each ON-DEVICE (speaker encoder), averages → a voiceprint, and saves it. Raw
// audio never leaves the browser — only the non-reversible embedding is POSTed.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createEmbedder } from '../../pages/owner/voice/speakerEmbed.js';
import { meanNormalize, ENROLL_TARGET, EMBED_DIM } from '../../pages/owner/voice/enrollVoice.js';
import { listEnrollments, saveEnrollment, deleteEnrollment } from '../../api/voiceEnroll.js';
import { useAuthStore } from '../../store/authStore.js';

const SR = 16000;
/**
 * The path this print is captured on. It must match the path it will be VERIFIED
 * on — a print taken on a laptop mic false-rejects the same person over an 8 kHz
 * Bluetooth link — so enrol with the headset connected, the way you will use it.
 */
const CAPTURE_CHANNEL = 'sco16k';
const CLIP_SECONDS = 1.6;
const ENCODER_URL = import.meta.env.VITE_SPEAKER_ENCODER_URL || '/wake/speaker_encoder.onnx';

const MicIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8" />
  </svg>
);
const TrashIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
  </svg>
);

// Capture `seconds` of 16 kHz mono PCM → Float32Array. Raw mic (no browser DSP) to match how
// the encoder's training/enrollment audio is captured.
async function captureClip(seconds) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, sampleRate: SR, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const ctx = new AudioContext({ sampleRate: SR });
  const src = ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(2048, 1, 1);
  const need = Math.round(seconds * SR);
  const buf = new Float32Array(need);
  let filled = 0;
  await new Promise((resolve) => {
    node.onaudioprocess = (e) => {
      const inp = e.inputBuffer.getChannelData(0);
      const n = Math.min(inp.length, need - filled);
      buf.set(inp.subarray(0, n), filled);
      filled += n;
      if (filled >= need) resolve();
    };
    src.connect(node); node.connect(ctx.destination);
  });
  try { node.disconnect(); src.disconnect(); stream.getTracks().forEach((t) => t.stop()); await ctx.close(); } catch { /* noop */ }
  return buf;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default function VoiceEnrollPanel() {
  const user = useAuthStore((st) => st.user);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState(0);
  const embedderRef = useRef(null);

  const refresh = useCallback(() => { listEnrollments().then(setRows).catch(() => {}); }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => () => { embedderRef.current = null; }, []);

  const enroll = useCallback(async () => {
    setBusy(true); setProgress(0);
    try {
      setStatus('Loading voice model…');
      if (!embedderRef.current?.ready) embedderRef.current = await createEmbedder({ modelUrl: ENCODER_URL });
      if (!embedderRef.current?.ready) { setStatus('Voice model failed to load'); return; }
      const vecs = [];
      for (let i = 0; i < ENROLL_TARGET; i++) {
        for (const t of ['Get ready…', '3', '2', '1', 'Say "Suno Chotu"']) { setStatus(t); await sleep(t === 'Say "Suno Chotu"' ? 0 : 450); }
        const clip = await captureClip(CLIP_SECONDS);
        const v = await embedderRef.current.embed(clip);
        if (v) { vecs.push(v); setProgress(vecs.length); }
        setStatus('Got it'); await sleep(350);
      }
      if (vecs.length < 3) { setStatus('Not enough clear samples — try again'); return; }
      const voiceprint = meanNormalize(vecs);
      setStatus('Saving…');
      // Name it after the person, so an owner reviewing the roster can tell whose
      // print is whose. 'My voice' read fine when only the owner could enrol.
      await saveEnrollment({
        label: user?.name || user?.email || 'My voice',
        vector: voiceprint,
        dim: EMBED_DIM,
        channel: CAPTURE_CHANNEL,
      });
      setStatus('Enrolled ✓'); refresh();
    } catch (e) {
      setStatus(`Failed: ${e?.message || 'mic/error'}`);
    } finally {
      setBusy(false); setProgress(0);
    }
  }, [refresh]);

  const remove = useCallback(async (id) => {
    try { await deleteEnrollment(id); refresh(); } catch { /* noop */ }
  }, [refresh]);

  return (
    <div className="rounded-xl border border-gray-200 p-4">
      <div className="flex items-center justify-between mb-2">
        <div>
          <h3 className="font-semibold text-gray-900">Voice unlock (biometric)</h3>
          <p className="text-sm text-gray-500">Only enrolled voices wake Sling. Say “Suno Chotu” {ENROLL_TARGET} times.</p>
        </div>
        <button
          onClick={enroll} disabled={busy}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          <MicIcon /> {busy ? 'Recording…' : 'Enroll my voice'}
        </button>
      </div>

      {busy && (
        <div className="my-3">
          <div className="text-sm font-medium text-indigo-700 min-h-[20px]">{status}</div>
          <div className="mt-1 h-2 w-full rounded bg-gray-100 overflow-hidden">
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${(progress / ENROLL_TARGET) * 100}%` }} />
          </div>
          <div className="text-xs text-gray-400 mt-1">{progress}/{ENROLL_TARGET} captured</div>
        </div>
      )}
      {!busy && status && <div className="my-2 text-sm text-gray-600">{status}</div>}

      <ul className="divide-y divide-gray-100">
        {rows.length === 0 && <li className="py-2 text-sm text-gray-400">No voices enrolled yet.</li>}
        {rows.map((e) => (
          <li key={e.id} className="flex items-center justify-between py-2">
            <span className="text-sm text-gray-800">{e.label}
              <span className="text-gray-400"> · {new Date(e.enrolledAt).toLocaleDateString()}</span>
            </span>
            <button onClick={() => remove(e.id)} className="text-gray-400 hover:text-red-600" aria-label="Delete voiceprint">
              <TrashIcon />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
