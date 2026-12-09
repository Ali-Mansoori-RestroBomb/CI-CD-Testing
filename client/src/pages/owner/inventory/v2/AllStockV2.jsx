import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useRestaurant } from '../../../../context/RestaurantContext.jsx';
import { listStock, acceptAllSuggestedPars } from '../../../../api/stockV2.js';
import { hasPlanFeature } from '../../../../config/plans.js';
import StockRowSheet from './StockRowSheet.jsx';
import IngredientDetailsSheet from './IngredientDetailsSheet.jsx';
import { fmt } from './format.js';
import { hasParSuggestion, needsParFromSuggestion } from './parSuggestion.js';

// Fix round 1, Finding I1: /inventory now redirects a v2 outlet straight to
// this screen (Slice 8a), which left Daily register, Order supplies, Recipes
// & mixes and Reports with no UI path at all — before, InventoryHome linked
// all four. Spec §5 makes All stock the home of that set, so the redirect
// stays and the links move here instead. Labels are copied verbatim from
// InventoryHome's tiles / the sidebar (spec §2: no new vocabulary) — "Daily
// register" (OwnerLayout.jsx), "Order supplies" / "Recipes & mixes" /
// "Reports" (InventoryHome.jsx). Packaging is not listed separately: spec
// §5.2 folds it into Recipes & mixes as a tab, same as its own /inventory/
// packaging redirect does. Order supplies always links out, even with
// purchasingV2 off — PurchasingGate itself (not this screen) already
// degrades gracefully to a message pointing back at Add stock here, the same
// pattern InventoryHome used (its tile was never conditionally hidden).
//
// Fix round 1, Finding I1: Daily register is a dead link on every real v2
// outlet — `requireDailyRegisterV2.js` forbids flipping `dailyRegisterV2` to
// true until the submit-vs-reopen race is closed, and `/daily-stock`
// (`DailyStockGate`, `alsoRequiresFlag="dailyRegisterV2"`) falls back to a
// route that no longer resolves once Slice 8a's `/inventory` redirect is
// live. Gate it the same way the sidebar already does
// (`OwnerLayout.jsx`'s `flag: 'dailyRegisterV2'`) so it only appears once
// the flag is actually on.
const NAV_LINKS = [
  { to: '/inventory/order', label: 'Order supplies' },
  { to: '/inventory/recipes', label: 'Recipes & mixes' },
  { to: '/inventory/reports', label: 'Reports' },
];

/** Inline SVG — the client has no icon library and emoji are not permitted. */
function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"
         className="h-4 w-4" aria-hidden="true">
      <circle cx="9" cy="9" r="6" />
      <path d="M13.5 13.5 17 17" strokeLinecap="round" />
    </svg>
  );
}

const STATUS_STYLE = {
  out: 'bg-red-50 text-red-700 border-red-200',
  low: 'bg-amber-50 text-amber-800 border-amber-200',
  ok: 'bg-slate-50 text-slate-600 border-slate-200',
};
const STATUS_LABEL = { out: 'Out', low: 'Low', ok: '' };

/**
 * All stock — the inventory home screen (spec §5).
 *
 * Phone-first: this is read standing in a walk-in. The server decides the order
 * (out, then low, then everything by name) and the client renders exactly that.
 * Re-sorting here is how the Low-or-out group stops being first the moment
 * someone adds a filter.
 */
export default function AllStockV2() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const dailyRegisterV2 = restaurant?.flags?.dailyRegisterV2 === true;
  const supplierBillsV2 = restaurant?.flags?.supplierBillsV2 === true;
  const parEnabled = !!restaurant && hasPlanFeature(restaurant, 'brainSuggestedPar');

  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({ total: 0, outCount: 0, lowCount: 0, valueOnShelf: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [openRow, setOpenRow] = useState(null);
  const [creating, setCreating] = useState(false);
  const [parBusy, setParBusy] = useState(false);
  const [parError, setParError] = useState('');
  const [parNotice, setParNotice] = useState('');

  const load = useCallback(async () => {
    if (!rid) return undefined;
    setLoading(true);
    setError('');
    try {
      const { data } = await listStock(rid);
      const nextRows = data.rows || [];
      setRows(nextRows);
      setSummary(data.summary || { total: 0, outCount: 0, lowCount: 0, valueOnShelf: 0 });
      return nextRows;
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load stock');
      return undefined;
    } finally {
      setLoading(false);
    }
  }, [rid]);

  useEffect(() => { load(); }, [load]);

  // After a Count it / Add stock / Log waste / Produce write succeeds, the
  // list must refresh WITHOUT closing the sheet — the operator has to see the
  // confirmation ("Saved. 12 → 9.5 kg") before they dismiss it themselves
  // (Back, Esc or the backdrop). Also refreshes the open row's own figures so
  // a second action taken in the same sheet session (e.g. Back then Count it
  // again) reads live stock rather than what was on screen when it opened.
  const refreshOpenRow = useCallback(async () => {
    const nextRows = await load();
    if (!nextRows) return;
    setOpenRow((current) => {
      if (!current) return current;
      return nextRows.find((r) => r._id === current._id) || current;
    });
  }, [load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.name.toLowerCase().includes(q));
  }, [rows, query]);

  const unsetWithSuggestion = useMemo(
    () => (parEnabled ? rows.filter(needsParFromSuggestion).length : 0),
    [rows, parEnabled],
  );

  const useAllSuggestedPars = async () => {
    setParBusy(true);
    setParError('');
    setParNotice('');
    try {
      const { data } = await acceptAllSuggestedPars(rid);
      const n = Number(data?.accepted) || 0;
      setParNotice(`Par set on ${n} ingredient${n === 1 ? '' : 's'}.`);
      await load();
    } catch (err) {
      setParError(err?.response?.data?.error || 'Could not set pars');
    } finally {
      setParBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl px-3 pb-24 pt-4 lg:max-w-6xl lg:px-6">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-900">All stock</h1>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="min-h-[44px] rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700"
        >
          Add ingredient
        </button>
      </div>

      <nav aria-label="Inventory sections" className="mt-3 flex flex-wrap gap-2">
        {dailyRegisterV2 && (
          <Link
            to="/daily-stock"
            className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700"
          >
            Daily register
          </Link>
        )}
        {supplierBillsV2 && (
          <Link
            to="/inventory/bills"
            className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700"
          >
            Bills
          </Link>
        )}
        {NAV_LINKS.map((link) => (
          <Link
            key={link.to}
            to={link.to}
            className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700"
          >
            {link.label}
          </Link>
        ))}
      </nav>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2">
          <div className="text-xs text-red-700">Out</div>
          <div data-testid="summary-out" className="text-lg font-semibold text-red-800">{summary.outCount}</div>
        </div>
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
          <div className="text-xs text-amber-800">Low</div>
          <div data-testid="summary-low" className="text-lg font-semibold text-amber-900">{summary.lowCount}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-xs text-slate-500">On shelf</div>
          <div className="text-lg font-semibold text-slate-800">₹{fmt(summary.valueOnShelf)}</div>
        </div>
      </div>

      {unsetWithSuggestion > 0 && (
        <div data-testid="par-banner"
             className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2">
          <span className="text-sm text-indigo-900">
            {unsetWithSuggestion === 1
              ? '1 ingredient has no par. Brain has a suggested par for it.'
              : `${unsetWithSuggestion} ingredients have no par. Brain has a suggested par for each.`}
          </span>
          <button
            type="button"
            onClick={useAllSuggestedPars}
            disabled={parBusy}
            className="min-h-[44px] rounded-lg bg-indigo-600 px-3 text-sm font-medium text-white disabled:opacity-60"
          >
            Use suggested pars
          </button>
        </div>
      )}
      {parNotice && (
        <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{parNotice}</p>
      )}
      {parError && (
        <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{parError}</p>
      )}

      <label className="mt-3 flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
        <span className="text-slate-400"><SearchIcon /></span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search stock"
          className="w-full bg-transparent text-sm outline-none"
        />
      </label>

      {query.trim() && (
        <p data-testid="showing-count" className="mt-2 text-xs text-slate-500">
          Showing {shown.length} of {rows.length}
        </p>
      )}

      {error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && <p className="mt-4 text-sm text-slate-500">Loading…</p>}
      {!loading && !error && shown.length === 0 && (
        <p className="mt-6 text-sm text-slate-500">Nothing here yet.</p>
      )}

      <ul className="mt-3 grid grid-cols-1 gap-2 lg:grid-cols-2 2xl:grid-cols-3">
        {shown.map((row) => (
          <li key={row._id}>
            <button
              type="button"
              data-testid={`stock-row-${row._id}`}
              onClick={() => setOpenRow(row)}
              className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left active:bg-slate-50"
            >
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span data-testid="stock-row-name" className="truncate text-sm font-medium text-slate-900">
                    {row.name}
                  </span>
                  {row.kind === 'made' && (
                    <span data-testid={`kind-badge-${row._id}`}
                          className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                      mix
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  {fmt(row.stock)} {row.unit}
                  {row.par > 0 && <> · par {fmt(row.par)}</>}
                  {parEnabled && hasParSuggestion(row) && (
                    <>
                      {' · '}
                      <span data-testid={`suggested-par-${row._id}`} className="text-indigo-700">
                        suggested par {fmt(row.suggestedPar)}
                      </span>
                    </>
                  )}
                </span>
              </span>
              {STATUS_LABEL[row.status] && (
                <span className={`shrink-0 rounded border px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[row.status]}`}>
                  {STATUS_LABEL[row.status]}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>

      {openRow && (
        <StockRowSheet
          row={openRow}
          restaurantId={rid}
          parEnabled={parEnabled}
          onClose={() => setOpenRow(null)}
          onChanged={() => { setOpenRow(null); load(); }}
          onSaved={refreshOpenRow}
        />
      )}

      {creating && (
        <IngredientDetailsSheet
          restaurantId={rid}
          onClose={() => setCreating(false)}
          onChanged={() => { setCreating(false); load(); }}
        />
      )}
    </div>
  );
}
