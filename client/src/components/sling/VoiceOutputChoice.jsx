import { useEffect, useState } from 'react';
import { getVoiceOutput, setVoiceOutput } from '../../api/voiceEnroll.js';

const OPTIONS = [
  { value: 'auto', label: 'Auto', hint: 'Earpiece when one is connected, otherwise the phone loudspeaker.' },
  { value: 'earpiece', label: 'Earpiece only', hint: 'Always private. Without an earpiece, Chotu whispers on the call speaker.' },
  { value: 'speaker', label: 'Loudspeaker', hint: 'Out loud from the phone, even with a headset paired. For a counter you run alone.' },
];

/**
 * Where Chotu speaks for the signed-in person. Saved per PERSON, so whoever
 * logs into a phone gets their own choice, and a phone already running Chotu
 * switches the moment this is saved.
 */
export default function VoiceOutputChoice() {
  const [value, setValue] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    getVoiceOutput()
      .then((v) => { if (live) setValue(v); })
      .catch(() => { if (live) setError('Could not load your setting.'); });
    return () => { live = false; };
  }, []);

  async function choose(next) {
    if (next === value || saving) return;
    const prev = value;
    setValue(next);
    setSaving(true);
    setError('');
    try {
      setValue(await setVoiceOutput(next));
    } catch {
      setValue(prev);
      setError('Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mb-6 rounded-lg border border-gray-200 bg-white p-4">
      <h2 className="text-base font-semibold text-gray-900">Where should Chotu speak?</h2>
      <p className="mt-1 text-sm text-gray-600">Applies on any phone you are logged into.</p>
      <div className="mt-3 grid gap-2" role="radiogroup" aria-label="Where Chotu speaks">
        {OPTIONS.map((o) => {
          const active = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={value === null}
              onClick={() => choose(o.value)}
              className={`rounded-lg border px-3 py-2 text-left transition ${
                active ? 'border-orange-500 bg-orange-50' : 'border-gray-200 hover:border-gray-300'
              } disabled:opacity-50`}
            >
              <span className="block text-sm font-medium text-gray-900">{o.label}</span>
              <span className="block text-xs text-gray-600">{o.hint}</span>
            </button>
          );
        })}
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </section>
  );
}
