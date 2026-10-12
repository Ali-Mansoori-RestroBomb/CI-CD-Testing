import { canConvertUnit, entryUnitOptions } from '../../../../utils/unitConvert.js';

/**
 * One line of a rule: this dish consumes this much of this ingredient.
 *
 * Spec §3, first two commitments. A line asks for an ingredient and a quantity
 * and nothing else. "Differs by size" adds the variant column; "Only sometimes"
 * adds the condition row. An owner who needs neither never sees either, and
 * size × channel is never rendered as a grid — the matrix is what turns a recipe
 * screen into a spreadsheet, and a spreadsheet is how inventory becomes a problem.
 *
 * `when._open` is view state, not data: it keeps a freshly-added condition row
 * on screen after the control is clicked but before either field is chosen. It
 * must never be persisted or sent to the server — the sheet that owns saving
 * this recipe is responsible for stripping it from the payload first.
 */
export default function RecipeLineRow({
  line, ingredients, variantOptions = [], onChange, onRemove,
  allowVariants = true, allowConditions = true,
}) {
  const hasVariants = Array.isArray(line.variants) && line.variants.length > 0;
  const hasCondition = !!(line.when?.orderType || line.when?.variantKey || line.when?._open);
  const set = (patch) => onChange({ ...line, ...patch });

  // A key the menu no longer sells must still be visible, or the select shows
  // "Any size" while the saved rule silently never fires. A `variants[]` entry
  // also resolves by label (resolveLineQuantity), so it is only gone when
  // neither its key nor its label is on offer; `when.variantKey` has no label
  // fallback.
  const norm = (s) => String(s || '').trim().toLowerCase();
  const offeredKeys = new Set(variantOptions.map((v) => v.key));
  const offeredLabels = new Set(variantOptions.map((v) => norm(v.label)));
  const staleWhenKey = line.when?.variantKey && !offeredKeys.has(line.when.variantKey) ? line.when.variantKey : null;
  const variantGone = (v) => !offeredKeys.has(v.key) && !offeredLabels.has(norm(v.label));

  // Only units the converter can turn into this ingredient's stock unit are
  // offered — anything else is counted at factor 1 ("500 g" of a piece
  // ingredient takes out 500 pieces), and the server refuses it on save. A unit
  // saved before that check stays visible, marked, so the owner can see why
  // the save is refused and pick a working one.
  const stockUnit = ingredients.find((i) => i._id === line.ingredientId)?.unit || line.unit || '';
  const unitOptions = entryUnitOptions(stockUnit);
  const badUnit = line.unit && !canConvertUnit(line.unit, stockUnit) ? line.unit : null;
  // A blank unit means "the stock unit" to the server, so show that — never
  // the first option, which for a kg ingredient is g.
  const effective = line.unit || stockUnit;
  const unitValue = badUnit
    || unitOptions.find((u) => canConvertUnit(u, effective) && canConvertUnit(effective, u))
    || effective;

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[9rem] flex-1">
          <label className="block text-xs font-medium text-slate-600" htmlFor={`ing-${line.ingredientId}`}>
            Ingredient
          </label>
          <select
            id={`ing-${line.ingredientId}`}
            value={line.ingredientId}
            onChange={(e) => {
              const next = ingredients.find((i) => i._id === e.target.value);
              set({ ingredientId: e.target.value, name: next?.name, unit: next?.unit || line.unit });
            }}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm"
          >
            {ingredients.map((i) => <option key={i._id} value={i._id}>{i.name}</option>)}
          </select>
        </div>

        {!hasVariants && (
          <div className="w-24">
            <label className="block text-xs font-medium text-slate-600" htmlFor={`qty-${line.ingredientId}`}>
              Quantity
            </label>
            <input
              id={`qty-${line.ingredientId}`}
              type="number" inputMode="decimal" step="any" min="0"
              value={line.qty ?? ''}
              onChange={(e) => set({ qty: e.target.value === '' ? '' : Number(e.target.value) })}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-base tabular-nums"
            />
          </div>
        )}

        <div className="w-32">
          <label className="block text-xs font-medium text-slate-600" htmlFor={`unit-${line.ingredientId}`}>Unit</label>
          <select
            id={`unit-${line.ingredientId}`}
            data-testid="line-unit"
            value={unitValue}
            onChange={(e) => set({ unit: e.target.value })}
            aria-invalid={badUnit ? true : undefined}
            className={`mt-1 min-h-[44px] w-full rounded-lg border px-2 text-sm ${badUnit ? 'border-amber-500' : 'border-slate-200'}`}
          >
            {unitOptions.map((u) => <option key={u} value={u}>{u}</option>)}
            {badUnit && !unitOptions.includes(badUnit) && <option value={badUnit}>{`${badUnit} (miscounts)`}</option>}
          </select>
        </div>

        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${line.name || 'line'}`}
          className="min-h-[44px] rounded-lg border border-slate-200 px-3 text-sm text-slate-600"
        >
          Remove
        </button>
      </div>

      {badUnit && (
        <p data-testid="line-unit-warning" role="alert" className="mt-2 text-xs text-amber-700">
          {`${line.name || 'This ingredient'} is counted in ${stockUnit}, so "${badUnit}" would be miscounted. Pick ${unitOptions.join(' or ')}.`}
        </p>
      )}

      {hasVariants && (
        <div className="mt-3">
          <p className="text-xs font-medium text-slate-600">Quantity by size</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {line.variants.map((v, idx) => (
              <label key={v.key} className="text-xs text-slate-600">
                {variantGone(v) ? `${v.label} (no longer sold)` : v.label}
                <input
                  data-testid={`variant-qty-${v.key}`}
                  type="number" inputMode="decimal" step="any" min="0"
                  value={v.qty ?? ''}
                  onChange={(e) => {
                    const variants = line.variants.map((x, i) => (
                      i === idx ? { ...x, qty: e.target.value === '' ? '' : Number(e.target.value) } : x));
                    set({ variants });
                  }}
                  className="mt-1 block min-h-[44px] w-24 rounded-lg border border-slate-200 px-2 text-base tabular-nums"
                />
              </label>
            ))}
            <button
              type="button"
              onClick={() => set({ variants: null })}
              className="inline-flex min-h-[44px] items-center self-end text-xs text-slate-500 underline"
            >
              Same for every size
            </button>
          </div>
        </div>
      )}

      {hasCondition && (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-2">
          <div>
            <label className="block text-xs font-medium text-slate-600" htmlFor={`ot-${line.ingredientId}`}>
              Only on
            </label>
            <select
              id={`ot-${line.ingredientId}`}
              data-testid="condition-order-type"
              value={line.when?.orderType || ''}
              onChange={(e) => set({ when: { ...line.when, orderType: e.target.value || null } })}
              className="mt-1 min-h-[44px] rounded-lg border border-slate-200 px-2 text-sm"
            >
              <option value="">Any order</option>
              <option value="dine_in">Dine-in</option>
              <option value="delivery">Delivery</option>
              <option value="counter">Takeaway</option>
            </select>
          </div>

          {(variantOptions.length > 0 || line.when?.variantKey) && (
            <div>
              <label className="block text-xs font-medium text-slate-600" htmlFor={`vk-${line.ingredientId}`}>
                Only for size
              </label>
              <select
                id={`vk-${line.ingredientId}`}
                data-testid="condition-variant"
                value={line.when?.variantKey || ''}
                onChange={(e) => set({ when: { ...line.when, variantKey: e.target.value || null } })}
                className="mt-1 min-h-[44px] rounded-lg border border-slate-200 px-2 text-sm"
              >
                <option value="">Any size</option>
                {variantOptions.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
                {staleWhenKey && <option value={staleWhenKey}>{`${staleWhenKey} (no longer sold)`}</option>}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={() => set({ when: { orderType: null, variantKey: null } })}
            className="inline-flex min-h-[44px] items-center self-end text-xs text-slate-500 underline"
          >
            Always
          </button>
        </div>
      )}

      <div className="mt-2 flex gap-3">
        {allowVariants && !hasVariants && variantOptions.length > 0 && (
          <button
            type="button"
            onClick={() => set({
              variants: variantOptions.map((v) => ({ key: v.key, label: v.label, qty: line.qty })),
            })}
            className="inline-flex min-h-[44px] items-center text-xs font-medium text-slate-600 underline"
          >
            Differs by size
          </button>
        )}
        {allowConditions && !hasCondition && (
          <button
            type="button"
            onClick={() => set({ when: { orderType: null, variantKey: null, _open: true } })}
            className="inline-flex min-h-[44px] items-center text-xs font-medium text-slate-600 underline"
          >
            Only sometimes
          </button>
        )}
      </div>
    </li>
  );
}
