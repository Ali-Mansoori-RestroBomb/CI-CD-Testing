import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRestaurant } from '../../../../context/RestaurantContext.jsx';
import { listRecipes } from '../../../../api/recipesV2.js';
import { listStock } from '../../../../api/stockV2.js';
import RecipeEditorSheet from './RecipeEditorSheet.jsx';

/**
 * Recipes & mixes — the landing view.
 *
 * It opens on coverage, not on a rule list, because spec §3 names that the single
 * highest-value thing here: a dish with no `item` rule and no `category` rule
 * deducts nothing every time it sells, and the only way to find that today is to
 * notice the stock never moved. A rule list answers "what have I written"; this
 * answers "what have I missed", which is the question that costs money.
 */
export default function RecipesV2() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;

  const [data, setData] = useState(null);
  const [ingredients, setIngredients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    if (!rid) return;
    setLoading(true);
    setError('');
    try {
      const [rules, stock] = await Promise.all([listRecipes(rid), listStock(rid)]);
      setData(rules.data);
      setIngredients(stock.data || []);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load recipes');
    } finally {
      setLoading(false);
    }
  }, [rid]);

  useEffect(() => { load(); }, [load]);

  const rules = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = data?.rules || [];
    return q ? all.filter((r) => r.matchName.toLowerCase().includes(q)) : all;
  }, [data, query]);

  const uncovered = data?.coverage?.uncovered || [];

  return (
    <div className="mx-auto w-full max-w-2xl px-3 pb-24 pt-4 lg:max-w-5xl lg:px-6">
      <h1 className="text-xl font-semibold tracking-tight text-slate-900">Recipes &amp; mixes</h1>

      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && <p className="mt-4 text-sm text-slate-500">Loading…</p>}

      {data && !loading && (
        <>
          {uncovered.length > 0 ? (
            <section className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-semibold text-amber-900">
                <span data-testid="uncovered-count">{uncovered.length}</span>
                {uncovered.length === 1 ? ' dish consumes nothing' : ' dishes consume nothing'}
              </p>
              <p className="mt-1 text-xs text-amber-800">
                These sell without moving any stock. Give each one a recipe, or put its whole
                category on one.
              </p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {uncovered.map((u) => (
                  <li key={String(u.menuItemId)}>
                    <button
                      type="button"
                      onClick={() => setEditing({ kind: 'dish', id: String(u.menuItemId), name: u.name, variantOptions: [] })}
                      className="min-h-[44px] rounded-lg border border-amber-300 bg-white px-3 text-sm font-medium text-amber-900"
                    >
                      {u.name}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              Every dish on sale consumes something.
            </p>
          )}

          <label className="mt-4 flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search recipes"
              className="w-full bg-transparent text-sm outline-none"
            />
          </label>

          <ul className="mt-3 space-y-2">
            {rules.map((r) => (
              <li key={r._id}>
                <button
                  type="button"
                  onClick={() => setEditing({
                    kind: r.scope === 'item' ? 'dish' : r.scope,
                    id: r.match || '-', name: r.matchName, variantOptions: [],
                  })}
                  className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2 text-left"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-900">{r.matchName}</span>
                    <span className="text-xs capitalize text-slate-500">{r.scope.replace('_', ' ')}</span>
                  </span>
                  <span data-testid={`rule-lines-${r._id}`} className="shrink-0 text-xs tabular-nums text-slate-500">
                    {r.lineCount} {r.lineCount === 1 ? 'line' : 'lines'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {editing && (
        <RecipeEditorSheet
          target={editing}
          restaurantId={rid}
          ingredients={ingredients}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}
