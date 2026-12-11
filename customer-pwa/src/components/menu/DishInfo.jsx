import { NUTRITION_ROWS, allergenLabel, containsLine, hasDishInfo } from '../../utils/dishInfo.js';

/**
 * Allergens + nutrition for a dish (flags.allergensNutrition). The public menu
 * only sends these fields with the flag on, so with it off every item lacks
 * them and both components render nothing.
 */

const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** One quiet line under a dish on the menu: "Contains milk, egg · 410 kcal". */
export function DishInfoLine({ item, className = '' }) {
  const contains = containsLine(item?.allergens);
  const kcal = typeof item?.nutrition?.calories === 'number' ? `${fmt(item.nutrition.calories)} kcal` : '';
  if (!contains && !kcal) return null;
  return (
    <p data-testid="dish-info-line" className={`mt-1 flex items-start gap-1 text-xs ${className}`}>
      {contains && (
        <svg className="mt-px h-3.5 w-3.5 shrink-0 text-amber-600" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path fillRule="evenodd" d="M8.5 2.9a1.7 1.7 0 0 1 3 0l6.3 11.4A1.7 1.7 0 0 1 16.3 17H3.7a1.7 1.7 0 0 1-1.5-2.7L8.5 2.9ZM10 7a.8.8 0 0 0-.8.8v3.4a.8.8 0 0 0 1.6 0V7.8A.8.8 0 0 0 10 7Zm0 7.6a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
        </svg>
      )}
      <span className="line-clamp-1">
        {contains && <span className="font-medium text-amber-800">{contains}</span>}
        {contains && kcal && <span className="text-gray-400"> · </span>}
        {kcal && <span className="text-gray-500">{kcal}</span>}
      </span>
    </p>
  );
}

/** The full block in the dish detail sheet. */
export function DishInfoPanel({ item }) {
  if (!hasDishInfo(item)) return null;
  const allergens = Array.isArray(item.allergens) ? item.allergens : [];
  const n = item.nutrition || {};
  const rows = NUTRITION_ROWS.filter((r) => typeof n[r.key] === 'number');
  return (
    <section data-testid="dish-info-panel" aria-label="Allergens and nutrition" className="mb-4 rounded-xl border border-gray-200 bg-gray-50 p-3">
      {(allergens.length > 0 || item.allergenNote) && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Allergens</p>
          {allergens.length > 0 ? (
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {allergens.map((a) => (
                <li key={a} className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                  {allergenLabel(a)}
                </li>
              ))}
            </ul>
          ) : null}
          {item.allergenNote && (
            <p className="mt-1.5 flex items-start gap-1 text-xs text-gray-600">
              <svg className="mt-px h-3.5 w-3.5 shrink-0 text-gray-400" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path fillRule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.8-11.2a.8.8 0 1 1-1.6 0 .8.8 0 0 1 1.6 0ZM9.2 9.2a.8.8 0 0 1 1.6 0v4a.8.8 0 0 1-1.6 0v-4Z" clipRule="evenodd" />
              </svg>
              {item.allergenNote}
            </p>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <div className={allergens.length > 0 || item.allergenNote ? 'mt-3 border-t border-gray-200 pt-3' : ''}>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
            Nutrition{n.servingSize ? <span className="font-normal normal-case tracking-normal"> · per serving ({n.servingSize})</span> : <span className="font-normal normal-case tracking-normal"> · per serving</span>}
          </p>
          <dl className="mt-1.5 grid grid-cols-4 gap-2">
            {rows.map((r) => (
              <div key={r.key} className="flex flex-col-reverse rounded-lg bg-white px-2 py-1.5 text-center">
                <dt className="text-[10px] text-gray-500">{r.label}</dt>
                <dd className="text-sm font-semibold text-gray-900">{fmt(n[r.key])}<span className="ml-0.5 text-[10px] font-normal text-gray-500">{r.unit}</span></dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <p className="mt-2 text-[10px] text-gray-400">As shared by the restaurant. Ask staff if you have a severe allergy.</p>
    </section>
  );
}
