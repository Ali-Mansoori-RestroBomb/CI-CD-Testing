import { useState } from 'react';

export default function ConsentScreen({ onContinue, onCancel }: { onContinue: () => void; onCancel: () => void }) {
  const [privacyViewed, setPrivacyViewed] = useState(false);
  const [termsViewed, setTermsViewed] = useState(false);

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
      <p style={{ fontSize: 12, marginTop: 12 }}>
        <a href="https://restrobomb.com/legal/privacy" target="_blank" rel="noreferrer" onClick={() => setPrivacyViewed(true)}>Privacy Policy</a>
        {' · '}
        <a href="https://restrobomb.com/legal/terms" target="_blank" rel="noreferrer" onClick={() => setTermsViewed(true)}>Terms of Service</a>
      </p>
      <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
        <button onClick={onCancel}>Cancel</button>
        <button onClick={onContinue} disabled={!privacyViewed || !termsViewed}>Continue</button>
      </div>
    </div>
  );
}
