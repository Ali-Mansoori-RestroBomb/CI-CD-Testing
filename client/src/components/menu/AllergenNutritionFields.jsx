import { useState } from 'react';
import { ALLERGEN_LABELS, NUTRITION_ROWS, allergenLabel } from './dishInfo.js';

/**
 * Allergens, a "may contain" note and nutrition for one dish
 * (flags.allergensNutrition). Controlled:
 *   value    = { allergens: string[], note: string, nutrition: { servingSize, calories, ... } }
 *   onChange = (next) => void
 * Allergens are the 14 standard keys as tap-on/tap-off chips; anything else
 * (an import that said "Kiwi") shows as a removable chip, and "Add other"
 * takes a new one. Nutrition boxes are strings here; the server checks them.
 */
export default function AllergenNutritionFields({ value, onChange }) {
  const [other, setOther] = useState('');
  const allergens = value?.allergens || [];
  const nutrition = value?.nutrition || {};
  const set = (patch) => onChange({ ...value, ...patch });

  const toggle = (key) => set({
    allergens: allergens.includes(key) ? allergens.filter((a) => a !== key) : [...allergens, key],
  });
  const extras = allergens.filter((a) => !ALLERGEN_LABELS[a]);
  const addOther = () => {
    const v = other.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!v) return;
    const known = Object.entries(ALLERGEN_LABELS).find(([, l]) => l.toLowerCase() === v.toLowerCase())?.[0];
    const next = known ?? v;
    if (!allergens.some((a) => a.toLowerCase() === next.toLowerCase())) set({ allergens: [...allergens, next] });
    setOther('');
  };
  const setN = (key, v) => set({ nutrition: { ...nutrition, [key]: v } });

  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1 text-sm font-medium text-gray-700">Contains</p>
        <p className="mb-2 text-xs text-gray-500">Tap every allergen this dish contains. Customers see these on the dish.</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Allergens">
          {Object.entries(ALLERGEN_LABELS).map(([key, label]) => {
            const on = allergens.includes(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(key)}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                  on ? 'border-amber-500 bg-amber-50 text-amber-800' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                }`}
              >
                {on && (
                  <svg className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                    <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z" clipRule="evenodd" />
                  </svg>
                )}
                {label}
              </button>
            );
          })}
          {extras.map((a) => (
            <span key={a} className="inline-flex items-center gap-1 rounded-full border border-amber-500 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800">
              {allergenLabel(a)}
              <button type="button" aria-label={`Remove ${a}`} onClick={() => set({ allergens: allergens.filter((x) => x !== a) })} className="rounded-full p-0.5 hover:bg-amber-100">
                <svg className="h-3 w-3" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M6.3 5 10 8.6 13.7 5 15 6.3 11.4 10l3.6 3.7-1.3 1.3-3.7-3.6L6.3 15 5 13.7 8.6 10 5 6.3z" /></svg>
              </button>
            </span>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <input
            aria-label="Other allergen"
            value={other}
            onChange={(e) => setOther(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOther(); } }}
            placeholder="Other allergen (e.g. kiwi)"
            maxLength={40}
            className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
          />
          <button type="button" onClick={addOther} className="shrink-0 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Add
          </button>
        </div>
      </div>

      <div>
        <label htmlFor="dish-allergen-note" className="mb-1 block text-sm font-medium text-gray-700">May contain (optional)</label>
        <input
          id="dish-allergen-note"
          value={value?.note || ''}
          onChange={(e) => set({ note: e.target.value })}
          placeholder="e.g. Made in a kitchen that handles nuts"
          maxLength={140}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
        />
      </div>

      <div>
        <p className="mb-1 text-sm font-medium text-gray-700">Nutrition per serving (optional)</p>
        <p className="mb-2 text-xs text-gray-500">Fill in only what you know. Empty boxes are not shown to customers.</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="col-span-2">
            <label htmlFor="dish-serving-size" className="mb-1 block text-xs font-medium text-gray-600">Serving size</label>
            <input
              id="dish-serving-size"
              value={nutrition.servingSize ?? ''}
              onChange={(e) => setN('servingSize', e.target.value)}
              placeholder="e.g. 250 g, 1 plate"
              maxLength={40}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
            />
          </div>
          {NUTRITION_ROWS.map((r) => (
            <div key={r.key}>
              <label htmlFor={`dish-n-${r.key}`} className="mb-1 block text-xs font-medium text-gray-600">{r.label} ({r.unit})</label>
              <input
                id={`dish-n-${r.key}`}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.1"
                value={nutrition[r.key] ?? ''}
                onChange={(e) => setN(r.key, e.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
