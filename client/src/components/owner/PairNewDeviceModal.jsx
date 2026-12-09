import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { startPairing, getAgentStatus } from '../../api/printAgent.js';

/**
 * Pair new device modal.
 * Flow: start pairing → render QR + code + countdown → poll status every 3s
 *       → on new agent detected, flip to success state → onPaired callback.
 *
 * Props:
 *   - open: bool
 *   - onClose: () => void
 *   - onPaired: () => void
 */
export default function PairNewDeviceModal({ open, onClose, onPaired }) {
  const [session, setSession] = useState(null);   // { pairingId, shortCode, qrPayload, expiresAt }
  const [error, setError] = useState(null);
  const [remainingSec, setRemainingSec] = useState(0);
  const [paired, setPaired] = useState(null);     // { deviceLabel, platform, version }
  const initialAgentCount = useRef(0);

  // Start pairing when modal opens.
  useEffect(() => {
    if (!open) {
      setSession(null);
      setError(null);
      setPaired(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        // Capture current agent count so we can detect a NEW agent appearing.
        try {
          const status = await getAgentStatus();
          initialAgentCount.current = status?.totalAgents || 0;
        } catch {
          initialAgentCount.current = 0;
        }
        const s = await startPairing();
        if (!cancelled) setSession(s);
      } catch (e) {
        if (!cancelled) setError(e?.response?.data?.error || e.message);
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  // Countdown.
  useEffect(() => {
    if (!session?.expiresAt) return;
    const expiresAtMs = new Date(session.expiresAt).getTime();
    const tick = () => {
      const remaining = Math.max(0, Math.round((expiresAtMs - Date.now()) / 1000));
      setRemainingSec(remaining);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [session]);

  // Poll for the new agent to connect.
  useEffect(() => {
    if (!session || paired) return;
    let cancelled = false;
    let timer;
    const poll = async () => {
      try {
        const status = await getAgentStatus();
        if (cancelled) return;
        if (status.totalAgents > initialAgentCount.current) {
          // New agent appeared — find the one whose lastSeenAt is newest.
          const sorted = [...status.agents].sort((a, b) => {
            const ta = a.lastSeenAt ? new Date(a.lastSeenAt).getTime() : 0;
            const tb = b.lastSeenAt ? new Date(b.lastSeenAt).getTime() : 0;
            return tb - ta;
          });
          setPaired(sorted[0]);
          return; // stop polling
        }
      } catch {
        /* ignore polling errors */
      }
      if (!cancelled) timer = setTimeout(poll, 3000);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [session, paired]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold">Pair a new printer device</h3>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700" aria-label="Close">✕</button>
        </div>

        {error && (
          <div className="text-sm text-red-700 mb-4">Error: {error}</div>
        )}

        {paired ? (
          <div className="space-y-3 text-center py-4">
            <div className="text-3xl">✅</div>
            <div className="font-semibold">Paired successfully</div>
            <div className="text-sm text-gray-700">
              {paired.deviceLabel || 'Device'} ({paired.platform === 'windows' ? 'Windows EXE' : 'Android'} v{paired.version || '—'})
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => {
                  setPaired(null);
                  setSession(null);
                  setTimeout(() => onPaired?.(), 0);
                }}
                className="px-3 py-1.5 text-sm bg-gray-100 rounded hover:bg-gray-200"
              >
                Pair another
              </button>
              <button
                onClick={() => { onPaired?.(); onClose(); }}
                className="px-3 py-1.5 text-sm bg-orange-500 text-white rounded hover:bg-orange-600"
              >
                Done
              </button>
            </div>
          </div>
        ) : session ? (
          <div className="space-y-4">
            <p className="text-sm text-gray-700">Scan the QR with the Android print-agent app:</p>
            <div className="flex justify-center bg-white p-3 rounded border border-gray-200">
              <QRCodeSVG value={session.qrPayload} size={180} level="M" includeMargin={false} />
            </div>
            <div className="text-sm text-gray-700">Or type this code in the Windows app:</div>
            <div className="flex items-center gap-3">
              <div className="font-mono text-2xl font-bold tracking-wider bg-gray-100 px-4 py-2 rounded select-all">
                {session.shortCode}
              </div>
              <button
                onClick={() => navigator.clipboard?.writeText(session.shortCode.replace('-', ''))}
                className="px-2 py-1 text-xs bg-gray-100 hover:bg-gray-200 rounded"
              >
                📋 Copy
              </button>
            </div>
            <div className="text-xs text-gray-600">
              {remainingSec > 0 ? `Expires in ${Math.floor(remainingSec / 60)}:${String(remainingSec % 60).padStart(2, '0')}` : 'Expired — close and reopen to get a new code.'}
            </div>
            <div className="flex items-center gap-2 text-sm text-gray-600">
              <span className="inline-block animate-pulse">◌</span> Waiting for device to connect…
            </div>
          </div>
        ) : (
          <div className="text-sm text-gray-500 py-4">Starting pairing session…</div>
        )}
      </div>
    </div>
  );
}
