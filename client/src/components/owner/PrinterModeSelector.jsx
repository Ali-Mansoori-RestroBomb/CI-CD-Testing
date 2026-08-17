import { useState } from 'react';
import axios from '../../api/axiosInstance.js';
import PairedDevicesList from './PairedDevicesList.jsx';
import PairNewDeviceModal from './PairNewDeviceModal.jsx';

const MODE_DESCRIPTIONS = {
  agent: 'A small app (Windows EXE or Android APK) installed on your counter device prints silently. Recommended.',
  bluetooth: 'Browser-side Web Bluetooth — manual click to print on this device. Works in Chrome/Edge desktop and Android Chrome.',
  browser_print: 'System print dialog — works with any printer your device knows. You confirm each print.',
  none: 'No printer configured.',
};

const LEGACY_VALUES = new Set(['lan', 'usb', 'local', 'network', 'browser']);

export default function PrinterModeSelector({ restaurant, onSettingsSaved }) {
  const initialMode = restaurant?.settings?.printerType || 'none';
  const [mode, setMode] = useState(initialMode);
  const [busy, setBusy] = useState(false);
  const [pairOpen, setPairOpen] = useState(false);
  const [listRefreshKey, setListRefreshKey] = useState(0);
  const isLegacy = LEGACY_VALUES.has(mode);

  async function saveMode(next) {
    setBusy(true);
    try {
      await axios.patch('/restaurants/me', { settings: { printerType: next } });
      setMode(next);
      onSettingsSaved?.();
    } catch (err) {
      alert('Failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <h3 className="font-semibold text-gray-900">Printer mode</h3>

      {isLegacy && (
        <div className="bg-amber-50 border border-amber-200 rounded p-3 text-sm">
          Your printer mode is on the legacy value <code className="bg-amber-100 px-1 rounded">{mode}</code>.
          Switch to <strong>Agent</strong> below to use the new pairing flow.
        </div>
      )}

      <div className="space-y-2">
        {['agent', 'bluetooth', 'browser_print', 'none'].map((m) => (
          <label key={m} className="flex items-start gap-2 cursor-pointer">
            <input
              type="radio"
              name="printerType"
              value={m}
              checked={mode === m}
              onChange={() => saveMode(m)}
              disabled={busy}
              className="mt-1"
            />
            <span>
              <span className="font-medium">
                {m === 'agent' ? 'Agent (recommended)'
                  : m === 'bluetooth' ? 'Web Bluetooth (manual)'
                  : m === 'browser_print' ? 'Browser print (manual)'
                  : 'None'}
              </span>
              <span className="block text-xs text-gray-600">{MODE_DESCRIPTIONS[m]}</span>
            </span>
          </label>
        ))}
      </div>

      {mode === 'agent' && (
        <div className="border rounded p-4 mt-4 bg-gray-50">
          <PairedDevicesList
            key={listRefreshKey}
            onPairClick={() => setPairOpen(true)}
            stations={restaurant?.settings?.kitchen?.stations}
          />
          <div className="mt-4 pt-3 border-t border-gray-200">
            <p className="text-xs text-gray-600 mb-2">Don't have the app yet?</p>
            <div className="flex flex-wrap gap-2 text-sm">
              <a
                href={`${import.meta.env.VITE_API_BASE_URL || ''}/print-agent/version`}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 bg-gray-200 rounded hover:bg-gray-300"
              >
                Get installer URLs
              </a>
            </div>
            <p className="text-xs text-gray-500 mt-2">
              The version endpoint returns direct download links for Windows + Android.
              Android app status: under development (use Windows EXE in the meantime).
            </p>
          </div>
        </div>
      )}

      {mode === 'bluetooth' && (
        <p className="text-sm text-gray-600">
          Use the existing "Print KOT" / "Print bill" buttons on order rows. The browser will pair
          with your BT printer on first click.
        </p>
      )}

      {mode === 'browser_print' && (
        <p className="text-sm text-gray-600">
          When you click a print button, your system print dialog opens. Choose your printer and confirm.
        </p>
      )}

      <PairNewDeviceModal
        open={pairOpen}
        onClose={() => setPairOpen(false)}
        onPaired={() => setListRefreshKey((k) => k + 1)}
      />
    </div>
  );
}
