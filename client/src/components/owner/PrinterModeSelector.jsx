import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';

const MODE_DESCRIPTIONS = {
  agent: 'EXE or Android app drives printing — silent, multi-printer support. Recommended.',
  bluetooth: 'Browser-side Web Bluetooth — manual click to print, single printer.',
  browser_print: 'System print dialog — works with any printer your device knows. You confirm each print.',
  none: 'No printer configured.',
};

export default function PrinterModeSelector({ restaurant, onSettingsSaved }) {
  const [mode, setMode] = useState(restaurant?.settings?.printerType || 'none');
  const [agentStatus, setAgentStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [savingToken, setSavingToken] = useState(false);

  useEffect(() => {
    if (mode === 'agent') {
      axios.get('/restaurants/me/print-agent/status')
        .then((res) => setAgentStatus(res.data))
        .catch(() => setAgentStatus({ connected: false }));
    }
  }, [mode]);

  async function saveMode(next) {
    setBusy(true);
    try {
      await axios.patch('/restaurants/me/settings', { printerType: next });
      setMode(next);
      onSettingsSaved?.();
    } catch (err) {
      alert('Failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setBusy(false);
    }
  }

  async function regenerateToken() {
    if (!confirm('Regenerating the agent token will disconnect the current EXE/Android app. Proceed?')) return;
    setSavingToken(true);
    try {
      const res = await axios.post('/restaurants/me/print-agent-token');
      const token = res.data.printAgentToken || res.data.token;
      window.prompt('Copy this token into your print agent app:', token);
    } catch (err) {
      alert('Failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setSavingToken(false);
    }
  }

  return (
    <div className="space-y-4">
      <h3 className="font-semibold text-gray-900">Printer mode</h3>
      <div className="space-y-2">
        {['agent', 'bluetooth', 'browser_print', 'none'].map((m) => (
          <label key={m} className="flex items-start gap-2 cursor-pointer">
            <input type="radio" name="printerType" value={m} checked={mode === m}
              onChange={() => saveMode(m)} disabled={busy} className="mt-1" />
            <span>
              <span className="font-medium">{m === 'agent' ? 'Agent (recommended)' :
                m === 'bluetooth' ? 'Web Bluetooth (manual)' :
                m === 'browser_print' ? 'Browser print (manual)' : 'None'}</span>
              <span className="block text-xs text-gray-600">{MODE_DESCRIPTIONS[m]}</span>
            </span>
          </label>
        ))}
      </div>

      {mode === 'agent' && (
        <div className="border rounded p-4 mt-4 bg-gray-50">
          <h4 className="font-semibold text-gray-900 mb-2">Print agent</h4>
          {agentStatus?.connected ? (
            <p className="text-sm text-green-700">● Connected ({agentStatus.version || 'unknown version'})</p>
          ) : agentStatus?.lastSeenAt ? (
            <p className="text-sm text-amber-700">● Offline (last seen {new Date(agentStatus.lastSeenAt).toLocaleString('en-IN')})</p>
          ) : (
            <p className="text-sm text-red-700">● Never connected — install the agent and paste a token</p>
          )}
          {agentStatus?.printerKeys?.length > 0 && (
            <div className="mt-2">
              <p className="text-xs text-gray-600 mb-1">Configured printers (synced from agent):</p>
              <ul className="text-sm">
                {agentStatus.printerKeys.map((k) => (
                  <li key={k}>✓ {k}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <button onClick={regenerateToken} disabled={savingToken}
              className="px-3 py-1.5 text-sm bg-orange-500 text-white rounded hover:bg-orange-600 disabled:opacity-50">
              {savingToken ? 'Generating…' : 'Generate / regenerate token'}
            </button>
            <a href="/downloads/print-agent-setup.exe"
               className="px-3 py-1.5 text-sm bg-gray-200 rounded hover:bg-gray-300">
              Download EXE installer
            </a>
          </div>
          <p className="text-xs text-gray-500 mt-3">Android app coming soon.</p>
        </div>
      )}

      {mode === 'bluetooth' && (
        <p className="text-sm text-gray-600">Use the existing "Print KOT" / "Print bill" buttons on order rows. The browser will pair with your BT printer on first click.</p>
      )}

      {mode === 'browser_print' && (
        <p className="text-sm text-gray-600">When you click a print button, your system print dialog opens. Choose your printer and confirm.</p>
      )}
    </div>
  );
}
