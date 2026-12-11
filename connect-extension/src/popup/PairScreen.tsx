import { useState } from 'react';
import { claimPairing } from '../background/api';
import { getOrCreateAgentId } from './useAgentId';
import type { AgentConfig } from '../shared/types';

export default function PairScreen({
  defaultServerUrl,
  onPaired,
}: {
  defaultServerUrl: string;
  onPaired: (cfg: Omit<AgentConfig, 'pairedAt'>) => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handlePair() {
    setBusy(true);
    setError(null);
    try {
      const agentId = await getOrCreateAgentId();
      const res = await claimPairing(defaultServerUrl, { code: code.trim(), agentId, version: '1.0.0' });
      onPaired({ token: res.token, serverUrl: res.serverUrl, agentId });
    } catch (e) {
      const msg = (e as Error).message;
      setError(msg.includes('INVALID') ? 'That code is invalid or expired. Get a fresh code from your dashboard.' : 'Could not pair. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: 16, width: 320, fontFamily: 'system-ui' }}>
      <h1 style={{ fontSize: 18, fontWeight: 600 }}>Pair this device</h1>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 8 }}>
        Open Restrobomb on your computer, go to Connect, and enter the 6-character code shown there.
      </p>
      <label style={{ display: 'block', fontSize: 12, marginTop: 12 }}>
        Pairing code
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="XXX-YYY"
          style={{ display: 'block', width: '100%', marginTop: 4, padding: 8, fontSize: 16, letterSpacing: 2 }}
        />
      </label>
      {error && <p role="alert" style={{ color: '#b91c1c', fontSize: 12, marginTop: 8 }}>{error}</p>}
      <button onClick={handlePair} disabled={busy || code.trim().length < 6} style={{ marginTop: 12 }}>
        Pair
      </button>
    </div>
  );
}
