import { useEffect, useMemo, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import { getAgentStatus } from '../../api/printAgent.js';
import { printerRoles, BILL_KEY, MAIN_KOT_KEY } from '../../utils/printerKeys.js';

/**
 * KOT printer routing by kitchen station (#30).
 *
 * Routing hangs off the stations already defined in Kitchen settings, rather than
 * a separate category→printer table. A station is exactly "the courses one
 * section cooks", so clubbing comes for free: "Main Course" already covers Main
 * Course AND Rice/Bread, and both land on one ticket.
 *
 * The options are the STATION roles — the same list `PairedDevicesList` ticks
 * against — annotated with whichever device answers each. Two earlier choices
 * both broke on the common counter-PC setup:
 *
 *  - labelling an option with the device name gave a shop whose one PC drives
 *    seven LAN printers seven identical rows reading "Counter PC";
 *  - offering only keys a device already reports made this unusable until the
 *    PC was configured, while the PC could only be configured by someone who
 *    already knew the keys. The key is derived from the station name, so it can
 *    be offered first and the device pointed at it after.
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
        // Which device answers which key. A bare key like "kot-tandoor" tells the
        // owner nothing about which machine will print, so the device rides along
        // as an annotation — never as the option's identity.
        const status = await getAgentStatus();
        const byKey = new Map();
        for (const a of status?.agents || []) {
          for (const k of a.printerKeys || []) {
            if (!k || k === MAIN_KOT_KEY || k === BILL_KEY) continue;   // the default ticket / receipts
            if (!byKey.has(k)) byKey.set(k, []);
            byKey.get(k).push(a.deviceLabel || 'Untitled device');
          }
        }
        if (!dead) setPrinters([...byKey].map(([key, devices]) => ({ key, devices })));
      } catch (_) { /* nothing paired yet — the station keys are still offered */ }
    })();
    return () => { dead = true; };
  }, []);

  /**
   * Every printer a station can be sent to: one per defined station, plus any key
   * a device reports that no station derives (hand-typed, or an older agent
   * build). Dropping those would silently un-route a printer working today.
   */
  const options = useMemo(() => {
    const list = printerRoles(saved)
      .filter((r) => r.key !== BILL_KEY && r.key !== MAIN_KOT_KEY)
      .map((r) => ({ key: r.key, label: r.label }));
    for (const p of printers) {
      if (!list.some((o) => o.key === p.key)) list.push({ key: p.key, label: p.key });
    }
    // Keep a saved-but-unknown key selectable — otherwise the select falls back to
    // "Main kitchen" on render and the next save silently wipes the routing.
    for (const s of stations) {
      if (s.printerKey && !list.some((o) => o.key === s.printerKey)) {
        list.push({ key: s.printerKey, label: s.printerKey });
      }
    }
    const deviceFor = new Map(printers.map((p) => [p.key, p.devices]));
    return list.map((o) => {
      const devices = deviceFor.get(o.key);
      return { ...o, text: `${o.label} — ${devices?.length ? devices.join(', ') : 'no device yet'}` };
    });
  }, [saved, printers, stations]);

  const unclaimed = options.filter((o) => o.text.endsWith('no device yet')).length;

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

      {unclaimed > 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {unclaimed} printer{unclaimed > 1 ? 's have' : ' has'} no device yet. Set the
          station up here, then open Printer settings and tick it on the machine that
          drives it. Until then those tickets print on the main kitchen printer.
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
              className="shrink-0 rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700"
            >
              <option value="">Main kitchen</option>
              {options.map((o) => (
                <option key={o.key} value={o.key}>{o.text}</option>
              ))}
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
