import { useState } from 'react';

export default function ConsentScreen({ onContinue, onCancel }: { onContinue: () => void; onCancel: () => void }) {
  const [agreed, setAgreed] = useState(false);

  return (
    <div style={{ padding: 16, width: 320, fontFamily: 'system-ui' }}>
      <h1 style={{ fontSize: 18, fontWeight: 600 }}>Restrobomb Connect</h1>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 8 }}>
        We help your restaurant by reading data from your existing POS — only when you're signed in, only when you ask us to.
      </p>
      <ul style={{ fontSize: 13, color: '#334155', marginTop: 8, paddingLeft: 18 }}>
        <li>Read order data from the POS you're signed into</li>
        <li>Trigger the POS's own Export, the same as if you clicked it</li>
        <li>Send the data to Restrobomb securely</li>
      </ul>
      <p style={{ fontSize: 12, color: '#64748b', marginTop: 12 }}>
        We never store your POS login, never change your POS data, never sell your data.
      </p>

      <label style={{ display: 'flex', gap: 8, marginTop: 16, fontSize: 13, color: '#334155', cursor: 'pointer', alignItems: 'flex-start' }}>
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          style={{ marginTop: 2, flexShrink: 0 }}
        />
        <span>
          I have read and agree to the{' '}
          <a href="https://restrobomb.com/legal/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>
          {' '}and{' '}
          <a href="https://restrobomb.com/legal/terms" target="_blank" rel="noreferrer">Terms of Service</a>.
        </span>
      </label>

      <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
        <button onClick={onCancel}>Cancel</button>
        <button onClick={onContinue} disabled={!agreed}>Continue</button>
      </div>
    </div>
  );
}
