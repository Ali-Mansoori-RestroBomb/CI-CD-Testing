import { useState, useEffect, useCallback } from 'react';
import { fetchSettings, saveSettings } from '../../api/notifications.js';
import { playTone } from '../../services/notificationSounds.js';
import { useNotificationStore } from '../../store/notificationStore.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const TYPE_LABELS = {
  pwa_order:      'PWA order',
  order_punched:  'Order punched',
  bill_asked:     'Bill asked',
  waiter_call:    'Waiter call',
  low_stock:      'Low stock',
  expiring_stock: 'Expiring stock',
};

const TYPE_ORDER = [
  'pwa_order',
  'order_punched',
  'bill_asked',
  'waiter_call',
  'low_stock',
  'expiring_stock',
];

const TONE_OPTIONS = [
  { value: 'rising',     label: 'Rising (2 notes up)' },
  { value: 'soft',       label: 'Soft (single)' },
  { value: 'triple',     label: 'Triple beep' },
  { value: 'chime',      label: 'Chime (ascending)' },
  { value: 'lowdouble',  label: 'Low double' },
  { value: 'descending', label: 'Descending (2 notes down)' },
  // Loud options for noisy kitchens/counters where the chimes above go unheard.
  { value: 'urgent',     label: 'Urgent — LOUD (6 sharp beeps)' },
  { value: 'siren',      label: 'Siren — LOUDEST (wailing)' },
];

const DEFAULT_TYPE = {
  enabled: true,
  sound: true,
  volume: 0.7,
  tone: 'rising',
  reAlertMinutes: null,
  // Keep ringing until someone marks it read, instead of one short tone. Off by
  // default: right for a counter that would otherwise miss an order, and
  // intolerable for a store that would not.
  ring: false,
};

// ---------------------------------------------------------------------------
// Icons (inline SVG, no emoji)
// ---------------------------------------------------------------------------

function IconVolume({ className = 'h-4 w-4' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M9.25 3.278a.75.75 0 0 0-1.17-.621L4.318 5.25H2.5A1.5 1.5 0 0 0 1 6.75v6.5A1.5 1.5 0 0 0 2.5 14.75h1.818l3.762 2.593a.75.75 0 0 0 1.17-.621V3.278ZM14.53 7.47a.75.75 0 0 0-1.06 1.06 2.5 2.5 0 0 1 0 3.536.75.75 0 0 0 1.06 1.06 4 4 0 0 0 0-5.656Z" />
    </svg>
  );
}

function IconMute({ className = 'h-4 w-4' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M9.25 3.278a.75.75 0 0 0-1.17-.621L4.318 5.25H2.5A1.5 1.5 0 0 0 1 6.75v6.5A1.5 1.5 0 0 0 2.5 14.75h1.818l3.762 2.593a.75.75 0 0 0 1.17-.621V3.278ZM15.28 7.22a.75.75 0 0 0-1.06 1.06L15.44 9.5l-1.22 1.22a.75.75 0 1 0 1.06 1.06l1.22-1.22 1.22 1.22a.75.75 0 1 0 1.06-1.06L18.56 9.5l1.22-1.22a.75.75 0 0 0-1.06-1.06L17.5 8.44l-1.22-1.22a.75.75 0 0 0-1.06 0l.06.06Z" />
    </svg>
  );
}

function IconPlay({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path d="M6.3 2.84A1.5 1.5 0 0 0 4 4.11v11.78a1.5 1.5 0 0 0 2.3 1.27l9.344-5.891a1.5 1.5 0 0 0 0-2.538L6.3 2.84Z" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Toggle pill sub-component
// ---------------------------------------------------------------------------

function TogglePill({ checked, onChange, id, label, disabled = false }) {
  return (
    <label htmlFor={id} className="relative inline-flex cursor-pointer items-center">
      <input
        id={id}
        type="checkbox"
        className="sr-only"
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        aria-label={label}
      />
      <div
        aria-hidden="true"
        className={`h-5 w-9 rounded-full transition-colors duration-150 ${checked ? 'bg-orange-500' : 'bg-slate-300'} ${disabled ? 'opacity-50' : ''}`}
      />
      <div
        aria-hidden="true"
        className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform duration-150 ${checked ? 'translate-x-4' : 'translate-x-0'}`}
      />
    </label>
  );
}

// ---------------------------------------------------------------------------
// Per-type row
// ---------------------------------------------------------------------------

function TypeRow({ typeKey, row, onChange }) {
  const label = TYPE_LABELS[typeKey] ?? typeKey;
  const rowId = `notif-${typeKey}`;

  const handleTest = () => {
    playTone(row.tone, { volume: row.volume });
  };

  return (
    <div className={`rounded-lg border p-3 transition-colors ${row.enabled ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50'}`}>
      {/* Row header: label + enable toggle */}
      <div className="flex items-center justify-between gap-4 mb-3">
        <span className="text-sm font-medium text-slate-800">{label}</span>
        <TogglePill
          id={`${rowId}-enable`}
          checked={row.enabled}
          onChange={(e) => onChange({ enabled: e.target.checked })}
          label={`Enable ${label}`}
        />
      </div>

      {/* Controls grid */}
      <div className={`grid gap-x-4 gap-y-3 ${row.enabled ? '' : 'pointer-events-none opacity-40'}`}
           style={{ gridTemplateColumns: 'auto auto 1fr auto auto auto' }}>

        {/* Sound toggle */}
        <div className="flex items-center gap-1.5">
          {row.sound
            ? <IconVolume className="h-4 w-4 text-orange-500" />
            : <IconMute className="h-4 w-4 text-slate-400" />
          }
          <TogglePill
            id={`${rowId}-sound`}
            checked={row.sound}
            onChange={(e) => onChange({ sound: e.target.checked })}
            label={`Sound for ${label}`}
          />
        </div>

        {/* Ring until answered */}
        <div className="flex items-center gap-1.5">
          <TogglePill
            id={`${rowId}-ring`}
            checked={row.ring === true}
            onChange={(e) => onChange({ ring: e.target.checked })}
            label={`Ring until answered for ${label}`}
          />
          <span className="text-xs text-slate-500 whitespace-nowrap">Ring till answered</span>
        </div>

        {/* Volume slider */}
        <div className="flex items-center gap-2 min-w-0">
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={row.volume}
            onChange={(e) => onChange({ volume: parseFloat(e.target.value) })}
            aria-label={`Volume for ${label}`}
            className="w-full cursor-pointer accent-orange-500 focus-visible:ring-2 focus-visible:ring-orange-400"
          />
          <span className="tabular-nums text-xs text-slate-500 shrink-0 w-8 text-right">
            {Math.round(row.volume * 100)}%
          </span>
        </div>

        {/* Tone select */}
        <select
          value={row.tone}
          onChange={(e) => onChange({ tone: e.target.value })}
          aria-label={`Tone for ${label}`}
          className="cursor-pointer rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus-visible:ring-2 focus-visible:ring-orange-400 focus:outline-none"
        >
          {TONE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        {/* Re-alert minutes */}
        <div className="flex items-center gap-1">
          <label htmlFor={`${rowId}-realert`} className="text-xs text-slate-500 shrink-0">Re-alert</label>
          <input
            id={`${rowId}-realert`}
            type="number"
            min={1}
            max={60}
            placeholder="off"
            value={row.reAlertMinutes ?? ''}
            onChange={(e) => {
              const val = e.target.value === '' ? null : parseInt(e.target.value, 10) || null;
              onChange({ reAlertMinutes: val });
            }}
            aria-label={`Re-alert minutes for ${label}`}
            className="tabular-nums w-14 rounded border border-slate-200 px-2 py-1 text-xs text-slate-700 focus-visible:ring-2 focus-visible:ring-orange-400 focus:outline-none"
          />
          <span className="text-xs text-slate-400">min</span>
        </div>

        {/* Test button */}
        <button
          type="button"
          onClick={handleTest}
          aria-label={`Test ${label}`}
          className="cursor-pointer flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-orange-400 focus:outline-none transition-colors"
        >
          <IconPlay />
          Test
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function NotificationSettings({ restaurantId }) {
  const [muteAll, setMuteAll] = useState(false);
  const [types, setTypes] = useState(() =>
    Object.fromEntries(TYPE_ORDER.map((k) => [k, { ...DEFAULT_TYPE }]))
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Fetch on mount
  useEffect(() => {
    if (!restaurantId) return;
    fetchSettings(restaurantId)
      .then((settings) => {
        if (!settings) return;
        if (typeof settings.muteAll === 'boolean') setMuteAll(settings.muteAll);
        if (settings.types) {
          setTypes((prev) => {
            const merged = { ...prev };
            for (const k of TYPE_ORDER) {
              if (settings.types[k]) merged[k] = { ...DEFAULT_TYPE, ...settings.types[k] };
            }
            return merged;
          });
        }
      })
      .catch(() => {
        /* non-fatal — keep defaults */
      })
      .finally(() => setLoading(false));
  }, [restaurantId]);

  const handleTypeChange = useCallback((typeKey, patch) => {
    setTypes((prev) => ({
      ...prev,
      [typeKey]: { ...prev[typeKey], ...patch },
    }));
  }, []);

  const handleSave = async () => {
    if (!restaurantId) return;
    setSaving(true);
    setErrorMsg('');
    setSavedMsg('');
    try {
      const result = await saveSettings(restaurantId, { muteAll, types });
      if (result) {
        if (typeof result.muteAll === 'boolean') setMuteAll(result.muteAll);
        if (result.types) {
          setTypes((prev) => {
            const merged = { ...prev };
            for (const k of TYPE_ORDER) {
              if (result.types[k]) merged[k] = { ...DEFAULT_TYPE, ...result.types[k] };
            }
            return merged;
          });
        }
        // Push merged settings into the shared store so the running useNotifications
        // hook immediately respects muteAll + per-type reAlertMinutes (no reload needed).
        useNotificationStore.getState().setSettings(result);
      }
      setSavedMsg('Settings saved');
      setTimeout(() => setSavedMsg(''), 2500);
    } catch (err) {
      setErrorMsg(err?.response?.data?.error || 'Failed to save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-slate-400">Loading notification settings...</p>;
  }

  return (
    <div className="space-y-5">
      {/* Global mute */}
      <div className="flex items-center justify-between rounded-lg border border-orange-200 bg-orange-50 px-4 py-3">
        <div>
          <p className="text-sm font-semibold text-slate-800">Mute all notifications</p>
          <p className="text-xs text-slate-500">Silences all in-app sounds regardless of per-type settings.</p>
        </div>
        <TogglePill
          id="notif-mute-all"
          checked={muteAll}
          onChange={(e) => setMuteAll(e.target.checked)}
          label="Mute all"
        />
      </div>

      {/* Per-type rows */}
      <div className={`space-y-2 ${muteAll ? 'opacity-60 pointer-events-none select-none' : ''}`}>
        {TYPE_ORDER.map((typeKey) => (
          <TypeRow
            key={typeKey}
            typeKey={typeKey}
            row={types[typeKey]}
            onChange={(patch) => handleTypeChange(typeKey, patch)}
          />
        ))}
      </div>

      {/* Footer: save + feedback */}
      <div className="flex items-center gap-4 pt-1">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          aria-label="Save notification settings"
          className="cursor-pointer rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-orange-400 focus:outline-none transition-colors"
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
        {savedMsg && (
          <span className="text-sm font-medium text-green-700" role="status">
            {savedMsg}
          </span>
        )}
        {errorMsg && (
          <span className="text-sm font-medium text-red-600" role="alert">
            {errorMsg}
          </span>
        )}
      </div>
    </div>
  );
}
