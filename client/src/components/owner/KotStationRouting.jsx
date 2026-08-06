import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import { getAgentStatus } from '../../api/printAgent.js';

/**
 * KOT printer routing by kitchen station (#30).
 *
 * Routing hangs off the stations already defined in Kitchen settings, rather than
 * a separate category→printer table. A station is exactly "the courses one
 * section cooks", so clubbing comes for free: "Main Course" already covers Main
 * Course AND Rice/Bread, and both land on one ticket.
 *
 * Printer options come from the keys paired agents actually register, so a
 * station cannot be pointed at a printer that does not exist.
 */
const COURSE_LABELS = {
  1: 'Starters', 2: 'Main Course', 3: 'Rice/Bread', 4: 'Desserts', 5: 'Beverages',
};

export default function KotStationRouting({ restaurant, onSaved }) {
  const saved = restaurant?.settings?.kitchen?.stations || [];
  const [stations, setStations] = useState(() => saved.map((s) => ({ ...s })));
  const [printers, setPrinters] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const status = await getAgentStatus();
        // Label each option with the device that answers it. A bare key like
        // "kot-tandoor" tells the owner nothing about which machine will print.
        const byKey = new Map();
        for (const a of status?.agents || []) {
          for (const k of a.printerKeys || []) {
            if (!k || k === 'kot' || k === 'bill') continue;   // both are the default ticket / receipts
            if (!byKey.has(k)) byKey.set(k, []);
            byKey.get(k).push(a.deviceLabel || 'Untitled device');
          }
        }
        const list = [...byKey].map(([key, devices]) => ({ key, devices }));
        if (!dead) setPrinters(list);
      } catch (_) { /* nothing paired yet — only the main ticket is offered */ }
    })();
    return () => { dead = true; };
  }, []);

  const setPrinter = (name, printerKey) => setStations((prev) =>
    prev.map((s) => (s.name === name ? { ...s, printerKey: printerKey || undefined } : s))
  );

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      // Send the whole stations array — the server sanitises names, courses and
      // chef counts in one place, so routing rides along with them.
      await axios.patch('/restaurants/me', { settings: { kitchen: { stations } } });
      onSaved?.();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save routing');
    } finally {
      setSaving(false);
    }
  };

  if (!saved.length) {
    return (
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
        No kitchen stations defined yet. Add them under Kitchen settings first —
        each station can then be given its own printer here.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">
        Give a station its own printer and it receives only the courses it cooks.
        A station covering several courses prints them on one ticket. Anything left
        on <span className="font-medium">Main kitchen</span> stays on the usual ticket.
      </p>

      {printers.length === 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          No extra printers are paired yet. Pair a second device in Printer settings
          and tick which station it prints — it will then appear here.
        </p>
      )}

      <div className="divide-y divide-gray-100 rounded-lg border border-gray-200">
        {stations.map((s) => (
          <div key={s.name} className="flex items-center justify-between gap-3 px-3 py-2.5">
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-gray-800">{s.name}</span>
              <span className="block truncate text-xs text-gray-500">
                {(s.courseOrders || []).map((c) => COURSE_LABELS[c] || `Course ${c}`).join(', ') || 'No courses'}
              </span>
            </span>
            <select
              aria-label={`Printer for ${s.name}`}
              value={s.printerKey || ''}
              onChange={(e) => setPrinter(s.name, e.target.value)}
              disabled={printers.length === 0 && !s.printerKey}
              className="shrink-0 rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 disabled:opacity-50"
            >
              <option value="">Main kitchen</option>
              {printers.map((p) => (
                <option key={p.key} value={p.key}>{p.devices.join(' + ')}</option>
              ))}
              {/* Keep an already-saved printer selectable even when no paired device
                  currently claims it — otherwise the select would silently fall back
                  to "Main kitchen" and the next save would wipe the routing. */}
              {s.printerKey && !printers.some((p) => p.key === s.printerKey) && (
                <option value={s.printerKey}>{s.printerKey} (device offline)</option>
              )}
            </select>
          </div>
        ))}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button
        type="button"
        onClick={save}
        disabled={saving}
        className="min-h-[44px] rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
      >
        {saving ? 'Saving…' : 'Save routing'}
      </button>
    </div>
  );
}
