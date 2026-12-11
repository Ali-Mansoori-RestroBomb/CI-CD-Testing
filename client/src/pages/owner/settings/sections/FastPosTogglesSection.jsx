/**
 * FastPosTogglesSection — captureCustomer + showImages toggles + spot-map timer
 * settings (table time limit, prep buffer) for Fast POS.
 *
 * Gate: hasPlanFeature(r, 'fastPos') — enforced at the category level in the registry.
 * Props: { restaurant, save, refetch, notify }
 *   save(patchBody) — PATCH /restaurants/me, then refetch + success toast (from shell).
 *
 * Every save sends the COMPLETE fastPos sub-object so no field is dropped.
 */
import { useState, useEffect } from 'react';
import VoiceEnrollPanel from '../../../../components/sling/VoiceEnrollPanel.jsx';

/**
 * Which home Fast POS renders. Values are the long-standing settings.fastOrderMode
 * enum — 'takeaway' is the token/counter mode we now call Flash POS.
 */
const POS_MODES = [
  { value: 'dine_in', label: 'Fast POS (tables)', hint: 'Spot grid home. A running tab per table.' },
  { value: 'takeaway', label: 'Flash POS (tokens)', hint: 'No tables. Every order is a token — pay now, or keep an open tab.' },
  { value: 'both', label: 'Both', hint: 'Spot grid plus a takeaway lane.' },
];

export default function FastPosTogglesSection({ restaurant, save, refetch }) {
  const fp = restaurant?.settings?.fastPos || {};
  const [captureCustomer, setCaptureCustomer] = useState(fp.captureCustomer ?? true);
  const [showImages, setShowImages] = useState(fp.showImages ?? false);
  const [showOffers, setShowOffers] = useState(fp.showOffersOnSettle ?? true);
  const [tableLimit, setTableLimit] = useState(fp.tableTimeLimitMinutes ?? 30);
  const [prepBuffer, setPrepBuffer] = useState(fp.prepBufferMinutes ?? 5);
  const [punchScreen, setPunchScreen] = useState(fp.punchScreen ?? 'standard');
  const [posMode, setPosMode] = useState(restaurant?.settings?.fastOrderMode || 'both');
  const [saving, setSaving] = useState(false);
    // Custom wake phrase settings
  const customWake = restaurant?.settings?.customWakeWord || {};
  const [wakePhrase, setWakePhrase] = useState(customWake.phrase || '');
  const [wakeEnabled, setWakeEnabled] = useState(!!customWake.enabled);
  const [wakeSamples, setWakeSamples] = useState([]);
  const [recordingWake, setRecordingWake] = useState(false);
  const [wakeError, setWakeError] = useState('');

  useEffect(() => {
    const f = restaurant?.settings?.fastPos || {};
    setCaptureCustomer(f.captureCustomer ?? true);
    setShowImages(f.showImages ?? false);
    setShowOffers(f.showOffersOnSettle ?? true);
    setTableLimit(f.tableTimeLimitMinutes ?? 30);
    setPrepBuffer(f.prepBufferMinutes ?? 5);
    setPunchScreen(f.punchScreen ?? 'standard');
  }, [restaurant?.settings?.fastPos]);

  useEffect(() => {
    setPosMode(restaurant?.settings?.fastOrderMode || 'both');
  }, [restaurant?.settings?.fastOrderMode]);

  /**
   * fastOrderMode is a SIBLING of settings.fastPos, not a field inside it —
   * merging it into the fastPos payload below would write it to the wrong place
   * and silently do nothing. It gets its own patch.
   */
  const savePosMode = async (value) => {
    setPosMode(value);
    setSaving(true);
    try {
      if (save) await save({ settings: { fastOrderMode: value } });
      if (value !== 'takeaway' && punchScreen === 'super') {
        setPunchScreen('standard');
        await persist({ punchScreen: 'standard' });
      }
    }
    finally { refetch?.(); setSaving(false); }
  };

  // Persist the full fastPos object (never a partial write).
  const persist = async (over) => {
    const next = {
      captureCustomer, showImages, showOffersOnSettle: showOffers,
      tableTimeLimitMinutes: tableLimit, prepBufferMinutes: prepBuffer,
      punchScreen,
      ...over,
    };
    setSaving(true);
    try { if (save) await save({ settings: { fastPos: next } }); }
    finally { refetch?.(); setSaving(false); }
  };

  const toggle = (field, next) => {
    if (field === 'captureCustomer') setCaptureCustomer(next);
    else if (field === 'showOffersOnSettle') setShowOffers(next);
    else setShowImages(next);
    persist({ [field]: next });
  };

  const savePunchScreen = (value) => {
    setPunchScreen(value);
    persist({ punchScreen: value });
  };

  const saveNumber = (field, raw, min, max, fallback) => {
    const n = Math.max(min, Math.min(max, Math.round(Number(raw) || fallback)));
    if (field === 'tableTimeLimitMinutes') setTableLimit(n);
    else setPrepBuffer(n);
    persist({ [field]: n });
  };

    // Recognize one spoken wake phrase using browser speech recognition.
  const recognizeWakeSample = () =>
    new Promise((resolve, reject) => {
      const SpeechRecognition =
        window.SpeechRecognition || window.webkitSpeechRecognition;

      if (!SpeechRecognition) {
        reject(new Error('Speech recognition is not supported. Please use Chrome or type the phrase.'));
        return;
      }

      const recognition = new SpeechRecognition();
      recognition.lang = 'en-IN';
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      let received = false;

      recognition.onresult = (event) => {
        const result = event.results?.[0]?.[0]?.transcript?.trim();
        if (result) {
          received = true;
          resolve(result);
        }
      };

      recognition.onerror = (event) => {
        reject(new Error(`Microphone recognition failed: ${event.error}`));
      };

      recognition.onend = () => {
        if (!received) reject(new Error('No phrase detected. Please try again.'));
      };

      recognition.start();
    });

  const recordWakePhrase = async () => {
    setWakeError('');
    setWakeSamples([]);
    setRecordingWake(true);

    const samples = [];

    try {
      for (let i = 0; i < 4; i += 1) {
        const spoken = await recognizeWakeSample();
        samples.push(spoken);
        setWakeSamples([...samples]);
      }

      // Use the most frequently recognized version as the suggested phrase.
      const counts = new Map();

      samples.forEach((sample) => {
        const key = sample.toLowerCase().trim();
        counts.set(key, (counts.get(key) || 0) + 1);
      });

      const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      const selected = samples.find(
        (sample) => sample.toLowerCase().trim() === best[0]
      );

      setWakePhrase(selected || samples[0]);
    } catch (error) {
      setWakeError(error.message || 'Could not record the phrase.');
    } finally {
      setRecordingWake(false);
    }
  };

  const saveCustomWakePhrase = async () => {
    const phrase = wakePhrase.trim();

    if (wakeEnabled && !phrase) {
      setWakeError('Enter or record a wake phrase first.');
      return;
    }

    if (phrase.length > 40) {
      setWakeError('Wake phrase must be 40 characters or fewer.');
      return;
    }

    setWakeError('');
    setSaving(true);

    try {
      if (save) {
        await save({
          settings: {
            customWakeWord: {
              phrase,
              enabled: wakeEnabled,
            },
          },
        });
      }
    } catch (error) {
      setWakeError(error?.response?.data?.error || 'Could not save wake phrase.');
    } finally {
      refetch?.();
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* POS mode — which home Fast POS renders */}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-800">POS mode</legend>
        {POS_MODES.map((m) => (
          <label
            key={m.value}
            className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100 focus-within:ring-2 focus-within:ring-orange-500/30"
          >
            <input
              type="radio"
              name="posMode"
              value={m.value}
              className="mt-0.5 h-4 w-4 border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              checked={posMode === m.value}
              disabled={saving}
              onChange={() => savePosMode(m.value)}
              aria-label={m.label}
            />
            <span>
              <span className="block text-sm font-medium text-slate-800">{m.label}</span>
              <span className="mt-0.5 block text-xs text-slate-500">{m.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {posMode === 'takeaway' && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-slate-800">Flash POS style</legend>
          {[
            { value: 'standard', label: 'Standard', hint: 'Category tabs, review the cart before paying.' },
            { value: 'super', label: 'Super Flash POS', hint: 'Full menu on one scroll, cart always visible. Built for a fast counter line.' },
          ].map((m) => (
            <label
              key={m.value}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100 focus-within:ring-2 focus-within:ring-orange-500/30"
            >
              <input
                type="radio"
                name="punchScreen"
                value={m.value}
                className="mt-0.5 h-4 w-4 border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                checked={punchScreen === m.value}
                disabled={saving}
                onChange={() => savePunchScreen(m.value)}
                aria-label={m.label}
              />
              <span>
                <span className="block text-sm font-medium text-slate-800">{m.label}</span>
                <span className="mt-0.5 block text-xs text-slate-500">{m.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {/* Capture customer name + phone */}
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100 focus-within:ring-2 focus-within:ring-orange-500/30">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          checked={captureCustomer}
          disabled={saving}
          onChange={(e) => toggle('captureCustomer', e.target.checked)}
          aria-label="Capture customer name and phone"
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">Capture customer name &amp; phone</span>
          <span className="mt-0.5 block text-xs text-slate-500">
            Shows a name&nbsp;+&nbsp;phone row at the top of Fast POS. Turn off for high-volume counters.
          </span>
        </span>
      </label>

      {/* Show item images on tiles */}
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100 focus-within:ring-2 focus-within:ring-orange-500/30">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          checked={showImages}
          disabled={saving}
          onChange={(e) => toggle('showImages', e.target.checked)}
          aria-label="Show item images on tiles"
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">Show item images on tiles</span>
          <span className="mt-0.5 block text-xs text-slate-500">
            Adds a thumbnail to each menu tile. Best for visual menus.
          </span>
        </span>
      </label>

      {/* Offers + promo code on the settle sheet */}
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100 focus-within:ring-2 focus-within:ring-orange-500/30">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          checked={showOffers}
          disabled={saving}
          onChange={(e) => toggle('showOffersOnSettle', e.target.checked)}
          aria-label="Show offers on the settle sheet"
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">Show offers on the settle sheet</span>
          <span className="mt-0.5 block text-xs text-slate-500">
            The Offers + promo-code block cashiers see while settling a bill. Turn off if offers shouldn't be picked at settle time.
          </span>
        </span>
      </label>

      {/* Spot-map timer */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <p className="text-sm font-medium text-slate-800">Table timer</p>
        <p className="mt-0.5 text-xs text-slate-500">
          Each spot &amp; takeaway shows how long it's been open. Past the allowed time it turns red and blinks.
          When the order's items have a prep‑time estimate we use <b>prep&nbsp;+&nbsp;buffer</b>; otherwise the table limit below.
        </p>
        <div className="mt-3 flex flex-wrap gap-4">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-700">Table time limit (min)</span>
            <input
              type="number" min={1} max={480} value={tableLimit} disabled={saving}
              onChange={(e) => setTableLimit(e.target.value)}
              onBlur={(e) => saveNumber('tableTimeLimitMinutes', e.target.value, 1, 480, 30)}
              className="w-28 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none focus:ring-1 focus:ring-orange-500"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-700">Prep buffer (min)</span>
            <input
              type="number" min={0} max={120} value={prepBuffer} disabled={saving}
              onChange={(e) => setPrepBuffer(e.target.value)}
              onBlur={(e) => saveNumber('prepBufferMinutes', e.target.value, 0, 120, 5)}
              className="w-28 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none focus:ring-1 focus:ring-orange-500"
            />
          </label>
        </div>
      </div>

      {/* Custom wake phrase */}
      <div className="space-y-3 rounded-lg border border-orange-200 bg-orange-50/50 p-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">
            Custom POS Wake Phrase
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Add one extra phrase to activate the Fast POS voice assistant.
            Your existing Chotu wake phrase will continue to work.
          </p>
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={wakeEnabled}
            disabled={saving || recordingWake}
            onChange={(e) => setWakeEnabled(e.target.checked)}
            className="h-4 w-4 rounded text-orange-600"
          />
          Enable custom wake phrase
        </label>

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-700">
            Type your wake phrase
          </span>
          <input
            type="text"
            maxLength={40}
            value={wakePhrase}
            disabled={saving || recordingWake}
            onChange={(e) => setWakePhrase(e.target.value)}
            placeholder="Example: Buttler or Hey Mitra"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-orange-500 focus:outline-none focus:ring-1 focus:ring-orange-500"
          />
        </label>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <p className="text-sm font-medium text-slate-700">
            Or record using microphone
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Speak your chosen phrase four times. We'll use the most
            frequently recognized result.
          </p>

          <button
            type="button"
            onClick={recordWakePhrase}
            disabled={recordingWake || saving}
            className="mt-3 rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {recordingWake
              ? `Recording ${wakeSamples.length + 1} of 4...`
              : '🎙 Record phrase 4 times'}
          </button>

          {wakeSamples.length > 0 && (
            <div className="mt-3 space-y-1">
              <p className="text-xs font-medium text-slate-600">
                Recognized samples:
              </p>
              {wakeSamples.map((sample, index) => (
                <p key={index} className="text-xs text-slate-600">
                  {index + 1}. {sample}
                </p>
              ))}
            </div>
          )}
        </div>

        {wakeError && (
          <p role="alert" className="text-sm text-red-600">
            {wakeError}
          </p>
        )}

        <p className="text-xs text-slate-500">
          Demo mode: microphone samples identify the phrase through browser
          speech recognition. They do not train a new acoustic model.
        </p>

        <button
          type="button"
          onClick={saveCustomWakePhrase}
          disabled={saving || recordingWake}
          className="w-full rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-orange-700 disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Custom Wake Phrase'}
        </button>
      </div>

      {restaurant?.flags?.posVoiceBiometric && <VoiceEnrollPanel />}
    </div>
  );
}
