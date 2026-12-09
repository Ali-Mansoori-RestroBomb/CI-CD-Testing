import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SheetShell from './SheetShell.jsx';
import RecipeLineRow from './RecipeLineRow.jsx';
import DeductionPreview from './DeductionPreview.jsx';
import { getRecipe, saveRecipe } from '../../../../api/recipesV2.js';

const SCOPE_FOR = { dish: 'item', category: 'category', option: 'option', bill: 'bill', order_type: 'order_type' };

// No "Served with" tab: `option`-scope rules (what a modifier itself consumes)
// live in a SEPARATE document per option label (scope: 'option', match: the
// option's own name), and this editor loads exactly one document keyed on
// `target`. A tab here can't show them without its own load path, and until
// one exists, showing this document's own lines under a second label would
// silently tell the owner their modifier consumption is configured when it
// is not — worse than the tab just being absent.
const TABS = [
  ['ingredients', 'Ingredients'],
  ['packaging', 'Packaging'],
];

// Packaging is what rides on a channel (a box on delivery). A size condition
// ("brownie only on Large") is still part of the dish itself, so it stays on
// Ingredients — filing it under Packaging made a bowl's per-size brownie, cream
// and syrup look like they had vanished from its recipe.
const isPackaging = (l) => !!l.when?.orderType;

// `bill` rules describe what rides on every order and `order_type` rules
// describe what rides on one order type — neither is a dish's own recipe, so
// every line in either belongs to Packaging, whether or not it carries a
// `when`. This is not symmetric with the `item`/`category`/`option` case:
// verified against the refusal rules in server/src/models/v2/Recipe.js:105-126,
// a `bill` line MAY still carry `when.orderType` (e.g. "only on delivery"),
// while an `order_type` line can carry no condition at all (its `match`
// already names the order type; a variantKey could never fire either, since
// both scopes are collected once per order with no variant in context). Using
// `isPackaging` to route these scopes would leave an unconditioned `bill`
// line stranded on Ingredients, and would make the Packaging tab permanently
// empty for every `order_type` rule, since none of its lines can ever satisfy it.
const PACKAGING_ONLY_SCOPES = new Set(['bill', 'order_type']);

// The tab a line belongs to is decided once — when it loads, or on the tab it
// was added from — and kept as view state (`_tab`). Re-deriving it on every
// render moved a line to the other tab the moment the owner set its condition,
// so it disappeared from under them mid-edit.
const tabFor = (scope, l) => (PACKAGING_ONLY_SCOPES.has(scope) || isPackaging(l) ? 'packaging' : 'ingredients');

const blank = (v) => v === '' || v == null;

/** The first line that has no quantity anywhere — plain or per size. */
function missingQuantity(all) {
  return all.find((l) => {
    if (!l.ingredientId) return false;
    const sized = Array.isArray(l.variants) && l.variants.length;
    return sized ? l.variants.some((v) => blank(v.qty)) : blank(l.qty);
  });
}

/** "1 piece", or "1 piece · Large 2" for a line that differs by size. */
function describeLine(l) {
  const base = `${l.qty} ${l.unit}`.trim();
  const sizes = (l.variants || []).map((v) => `${v.label || v.key} ${v.qty}`);
  return [base, ...sizes].join(' · ');
}

/**
 * One editor for everything a dish consumes.
 *
 * The two tabs are a VIEW over a single rule document, not two documents.
 * `recipes_v2` carries a unique (restaurantId, scope, match) index — a dish has
 * exactly one `item` rule — so the Ingredients tab and the Packaging tab are two
 * lenses on the same `lines` array. For an `item`/`category`/`option` rule the
 * lens is "does this line ride on a channel" (see `isPackaging`); for a `bill` or
 * `order_type` rule every line is packaging by definition (see
 * `PACKAGING_ONLY_SCOPES` above). Either way `save` always sends the WHOLE
 * array: sending only the visible tab's lines would delete the other tab's
 * work on every save.
 */
export default function RecipeEditorSheet({ target, restaurantId, ingredients, onClose, onSaved }) {
  const scope = SCOPE_FOR[target.kind];
  // A `bill`/`order_type` rule's Ingredients tab is unconditionally empty
  // (see `PACKAGING_ONLY_SCOPES` / `shown` below) — landing there by default
  // made the very first thing a brand-new "Every bill"/order-type rule shows
  // a blank tab, with "Add ingredient" appearing to do nothing (the line it
  // adds is routed out of `shown` and dropped by `toPayload` on save, since
  // it never gets a fillable quantity field). Deriving the initial tab from
  // the SAME `PACKAGING_ONLY_SCOPES` set `shown` uses keeps the two in sync
  // by construction.
  const [tab, setTab] = useState(() => (PACKAGING_ONLY_SCOPES.has(scope) ? 'packaging' : 'ingredients'));
  const [lines, setLines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // `target.variantOptions` is only ever a caller-supplied guess (RecipesV2.jsx
  // has no priceVariants data at the point it builds `target` and passes `[]`)
  // — getRecipe's response carries the real list read from the MenuItem
  // document, and once it lands it must replace the guess, not merge with it.
  const [variantOptions, setVariantOptions] = useState(target.variantOptions || []);
  // Tracks the lines as they stood right after the last load/save, so
  // `dirty` (below) can tell the "Try an order" panel whether the server's
  // recipe still matches what's on screen — the preview endpoint always
  // reads what's saved, never the sheet's in-progress edits.
  const savedRef = useRef('[]');

  const [fromCategory, setFromCategory] = useState(null);

  // A line that differs by size has its plain quantity box hidden, so that box
  // is usually still blank. It used to be filtered out here on that blank —
  // silently dropping every per-size line on save. The plain `qty` is only the
  // fallback for an order whose size the line doesn't list, so the first
  // size's quantity stands in for it. A line with no quantity anywhere is
  // refused in `save`, not dropped; this filter only skips it for `dirty`.
  const toPayload = (all) => all
    .filter((l) => l.ingredientId && !missingQuantity([l]))
    .map((l) => ({
      ingredientId: l.ingredientId,
      qty: Number(blank(l.qty) && l.variants?.length ? l.variants[0].qty : l.qty),
      unit: l.unit,
      ...(Array.isArray(l.variants) && l.variants.length
        ? { variants: l.variants.map((v) => ({ key: v.key, label: v.label, qty: Number(v.qty) })) }
        : {}),
      // `_open` is view state — it keeps a freshly-added condition row on screen
      // and must never reach the server.
      when: { orderType: l.when?.orderType || null, variantKey: l.when?.variantKey || null },
    }));

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getRecipe(restaurantId, scope, target.id)
      .then((r) => {
        if (!alive) return;
        const loadedLines = (r.data.lines || []).map((l) => ({ ...l, _tab: tabFor(scope, l) }));
        setLines(loadedLines);
        setVariantOptions(r.data.variantOptions || []);
        setFromCategory(r.data.fromCategory || null);
        savedRef.current = JSON.stringify(toPayload(loadedLines));
        setError('');
      })
      .catch((e) => { if (alive) setError(e?.response?.data?.error || 'Could not open this recipe'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId, scope, target.id]);

  const dirty = JSON.stringify(toPayload(lines)) !== savedRef.current;

  const shown = useMemo(
    () => lines.filter((l) => (l._tab || tabFor(scope, l)) === tab),
    [lines, tab, scope],
  );

  const replace = useCallback((line, next) => {
    setLines((all) => all.map((l) => (l === line ? next : l)));
  }, []);

  async function save() {
    const missing = missingQuantity(lines);
    if (missing) {
      setError(`${missing.name || 'One ingredient'} has no quantity${missing.variants?.length ? ' for every size' : ''} — fill it in or remove the line.`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const payload = toPayload(lines);
      await saveRecipe(restaurantId, scope, target.id, { lines: payload });
      savedRef.current = JSON.stringify(payload);
      onSaved?.();
      onClose?.();
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not save this recipe');
    } finally {
      setBusy(false);
    }
  }

  // Seeding a guessed `orderType` only makes sense where the schema will
  // actually keep it. An `order_type` rule's own `match` already names the
  // channel, so `when.orderType` on one is redundant, and Recipe.js's
  // pre('validate') hook (server/src/models/v2/Recipe.js:119-122) rejects it
  // — a hardcoded 'delivery' guess here made the first save of any new line
  // on an order_type rule 400. Derived from `scope`, not from which tab is
  // active, so it stays correct if another scope ever gains the same
  // restriction.
  const canSeedOrderTypeCondition = scope !== 'order_type';

  const addLine = () => setLines((all) => [...all, {
    ingredientId: ingredients[0]?._id,
    name: ingredients[0]?.name,
    qty: '',
    unit: ingredients[0]?.unit || 'kg',
    variants: null,
    // Packaging-only scopes file every line under Packaging whatever tab it
    // was added from (their Ingredients tab is never shown a line).
    _tab: PACKAGING_ONLY_SCOPES.has(scope) ? 'packaging' : tab,
    when: tab === 'packaging' && canSeedOrderTypeCondition
      ? { orderType: 'delivery', variantKey: null }
      : { orderType: null, variantKey: null },
  }]);

  return (
    <SheetShell title={target.name} onClose={onClose}>
      <div role="tablist" className="flex gap-1 border-b border-slate-200">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-[44px] px-3 text-sm font-medium ${
              tab === key ? 'border-b-2 border-slate-900 text-slate-900' : 'text-slate-500'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && <p className="mt-4 text-sm text-slate-500">Opening…</p>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {!loading && (
        <>
          {fromCategory && tab === 'ingredients' && (
            <section data-testid="from-category" className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-medium text-slate-600">
                Already taken from the {fromCategory.name} category
              </p>
              <ul className="mt-1 space-y-0.5 text-sm text-slate-700">
                {fromCategory.lines.map((l, i) => (
                  <li key={`${l.ingredientId}-${i}`}>
                    {l.name} <span className="text-xs text-slate-500">{describeLine(l)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-slate-500">
                Add only what this dish takes on top — those are deducted as well.
              </p>
            </section>
          )}

          {shown.length === 0 && (
            <p className="mt-4 text-sm text-slate-500">
              {tab === 'packaging'
                ? 'Nothing is packed with this yet.'
                : fromCategory
                  ? 'Nothing extra for this dish yet.'
                  : 'This consumes nothing yet — add what it uses.'}
            </p>
          )}

          <ul className="mt-3 space-y-2">
            {shown.map((line, i) => (
              <RecipeLineRow
                key={`${line.ingredientId}-${i}`}
                line={line}
                ingredients={ingredients}
                variantOptions={variantOptions}
                onChange={(next) => replace(line, next)}
                onRemove={() => setLines((all) => all.filter((l) => l !== line))}
                allowVariants={tab !== 'packaging'}
                allowConditions
              />
            ))}
          </ul>

          <button
            type="button"
            onClick={addLine}
            className="mt-3 min-h-[44px] rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700"
          >
            Add ingredient
          </button>

          {scope === 'item' && (
            <DeductionPreview restaurantId={restaurantId} menuItemId={target.id} sizes={variantOptions} dirty={dirty} />
          )}

          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={onClose}
                    className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-sm text-slate-700">
              Cancel
            </button>
            <button type="button" onClick={save} disabled={busy}
                    className="min-h-[44px] rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white disabled:opacity-40">
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </>
      )}
    </SheetShell>
  );
}
