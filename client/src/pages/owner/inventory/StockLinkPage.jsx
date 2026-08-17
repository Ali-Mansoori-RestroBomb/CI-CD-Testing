/**
 * StockLinkPage — "Link to stock".
 *
 * Connects single-product menu items (beverages/dimsum/momos — no recipe) and
 * single-ingredient add-ons (Extra Cheese, Ketchup) to a stock ingredient, so an
 * order auto-deducts from stock. Ingredients are auto-suggested by name.
 *   - Base items: qty per sale is automatic (1, or read from a 4pc/6pc choice).
 *   - Add-ons: the owner sets a measured amount (e.g. 30 g) per add-on.
 */
import { useEffect, useState, useCallback } from 'react';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import {
  getStockLinkSuggestions, saveStockLinks, removeStockLink,
  getAddonLinkSuggestions, saveAddonLinks, removeAddonLink,
} from '../../../api/inventory.js';
import SearchableSelect from '../../../components/ui/SearchableSelect.jsx';

const SELECT = 'w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-orange-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40';
const NUM = 'w-20 min-h-[40px] rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900 tabular-nums focus:border-orange-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40';
const BTN = 'min-h-[40px] rounded-lg px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/50 transition-colors';

function IngredientSelect({ value, ingredients, onChange }) {
  return (
    <SearchableSelect className={SELECT} value={value || ''} onChange={(e) => onChange(e.target.value)} aria-label="Pick ingredient">
      <option value="">Pick ingredient…</option>
      {ingredients.map((i) => (
        <option key={i._id} value={i._id}>{i.name}</option>
      ))}
    </SearchableSelect>
  );
}

export default function StockLinkPage() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const [loading, setLoading] = useState(true);
  const [baseItems, setBaseItems] = useState([]);
  const [baseIngredients, setBaseIngredients] = useState([]);
  const [addonItems, setAddonItems] = useState([]);
  const [addonIngredients, setAddonIngredients] = useState([]);
  const [draftBase, setDraftBase] = useState({}); // menuItemId -> ingredientId
  const [draftAddon, setDraftAddon] = useState({}); // label -> { ingredientId, quantity, unit }

  const load = useCallback(async () => {
    if (!rid) return;
    setLoading(true);
    try {
      const [b, a] = await Promise.all([getStockLinkSuggestions(rid), getAddonLinkSuggestions(rid)]);
      setBaseItems(b.data.items || []);
      setBaseIngredients(b.data.ingredients || []);
      setAddonItems(a.data.items || []);
      setAddonIngredients(a.data.ingredients || []);
      const db = {};
      (b.data.items || []).forEach((r) => { db[r.menuItemId] = r.linkedIngredientId || r.suggestedIngredientId || ''; });
      setDraftBase(db);
      const da = {};
      (a.data.items || []).forEach((r) => {
        da[r.label] = {
          ingredientId: r.linkedIngredientId || r.suggestedIngredientId || '',
          quantity: r.linkedQuantity ?? '',
          unit: r.linkedUnit || 'g',
        };
      });
      setDraftAddon(da);
    } finally {
      setLoading(false);
    }
  }, [rid]);

  useEffect(() => { load(); }, [load]);

  const linkBase = async (rows) => {
    const links = rows
      .map((r) => ({ menuItemId: r.menuItemId, ingredientId: draftBase[r.menuItemId] }))
      .filter((l) => l.ingredientId);
    if (!links.length) return;
    await saveStockLinks(rid, links);
    await load();
  };
  const unlinkBase = async (menuItemId) => { await removeStockLink(rid, menuItemId); await load(); };

  const linkAddon = async (label) => {
    const d = draftAddon[label];
    if (!d?.ingredientId || !d.quantity) return;
    await saveAddonLinks(rid, [{ optionLabel: label, ingredientId: d.ingredientId, quantity: Number(d.quantity), unit: d.unit || 'g' }]);
    await load();
  };
  const unlinkAddon = async (label) => { await removeAddonLink(rid, label); await load(); };

  if (loading) {
    return <div className="flex h-40 items-center justify-center text-sm text-slate-400">Loading…</div>;
  }

  const baseSuggested = baseItems.filter((r) => !r.linkedIngredientId && r.suggestionConfidence !== 'none');

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Link to stock" />
      <p className="mb-5 text-sm text-slate-500">
        Connect a beverage / dimsum / add-on to its stock ingredient so orders deduct automatically.
        Ingredients are suggested by name — confirm, and you're done.
      </p>

      {/* ── Menu items ── */}
      <section className="mb-8 rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-800">Menu items</h2>
          {baseSuggested.length > 0 && (
            <button type="button" onClick={() => linkBase(baseSuggested)} className={`${BTN} bg-orange-500 text-white hover:bg-orange-600`}>
              Link all suggested ({baseSuggested.length})
            </button>
          )}
        </div>
        {baseItems.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">No single-product items (items with recipes are managed in Recipes).</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {baseItems.map((r) => (
              <li key={r.menuItemId} className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[1fr_1.4fr_auto_auto] sm:items-center">
                <span className="text-sm font-medium text-slate-800">{r.name}</span>
                <IngredientSelect
                  value={draftBase[r.menuItemId]}
                  ingredients={baseIngredients}
                  onChange={(v) => setDraftBase((p) => ({ ...p, [r.menuItemId]: v }))}
                />
                <span className="text-xs tabular-nums text-slate-500">
                  {r.hasVariants ? 'auto from choice' : '1 / sale'}
                </span>
                {r.linkedIngredientId ? (
                  <button type="button" onClick={() => unlinkBase(r.menuItemId)} className={`${BTN} border border-slate-300 text-slate-600 hover:bg-slate-50`}>Unlink</button>
                ) : (
                  <button type="button" onClick={() => linkBase([r])} disabled={!draftBase[r.menuItemId]} className={`${BTN} bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40`}>Link</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── Add-ons ── */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="mb-1 text-sm font-bold text-slate-800">Add-ons</h2>
        <p className="mb-3 text-xs text-slate-500">Set the amount each add-on uses (e.g. Extra Cheese = 30 g). Linking applies to every add-on with that name across the menu.</p>
        {addonItems.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">No add-ons found.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {addonItems.map((r) => {
              const d = draftAddon[r.label] || {};
              return (
                <li key={r.label} className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[1fr_1.3fr_auto_auto] sm:items-center">
                  <span className="text-sm font-medium text-slate-800">{r.label}<span className="ml-1.5 text-xs text-slate-400">×{r.count}</span></span>
                  <IngredientSelect
                    value={d.ingredientId}
                    ingredients={addonIngredients}
                    onChange={(v) => setDraftAddon((p) => ({ ...p, [r.label]: { ...d, ingredientId: v } }))}
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number" min="0" step="any" placeholder="amt"
                      className={NUM} value={d.quantity ?? ''}
                      onChange={(e) => setDraftAddon((p) => ({ ...p, [r.label]: { ...d, quantity: e.target.value } }))}
                    />
                    <select className={`${SELECT} w-20`} value={d.unit || 'g'} onChange={(e) => setDraftAddon((p) => ({ ...p, [r.label]: { ...d, unit: e.target.value } }))}>
                      <option value="g">g</option>
                      <option value="ml">ml</option>
                      <option value="piece">piece</option>
                    </select>
                  </div>
                  {r.linkedIngredientId ? (
                    <button type="button" onClick={() => unlinkAddon(r.label)} className={`${BTN} border border-slate-300 text-slate-600 hover:bg-slate-50`}>Unlink</button>
                  ) : (
                    <button type="button" onClick={() => linkAddon(r.label)} disabled={!d.ingredientId || !d.quantity} className={`${BTN} bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40`}>Link</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
