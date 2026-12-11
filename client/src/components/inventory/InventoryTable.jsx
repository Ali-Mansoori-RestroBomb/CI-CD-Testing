import { useState, useEffect, useMemo, useRef } from 'react';
import Card from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import Alert from '../ui/Alert.jsx';
import LinkedDishesCell from './LinkedDishesCell.jsx';
import {
  adjustIngredientStock,
  acceptSuggestedPar,
  acceptAllSuggestedPars,
} from '../../api/unifiedInventory.js';
import { useSocket } from '../../hooks/useSocket.js';
import ChotuMark from '../chotu/ChotuMark.jsx';
import { useChotuStrip } from '../chotu/useChotuStrip.js';

const NUM_INPUT = '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none [-moz-appearance:textfield] w-20 rounded-md border border-gray-300 px-2 py-1 text-sm';

function BrainExpectedCell({ row }) {
  if (row.expectedStockNow == null) return <span className="text-gray-400 text-xs">—</span>;
  const confidence = row.expectedConfidence || 'low';
  const variance = row.likelyVariance;
  const toneClass = variance
    ? 'text-red-700'
    : confidence === 'high'
      ? 'text-emerald-700'
      : 'text-gray-700';
  return (
    <span className={`${toneClass} inline-flex items-center gap-1`} title={`${confidence} confidence${variance ? ' · variance flagged' : ''}`}>
      {row.expectedStockNow} {row.unit}
      {variance && <span aria-hidden>⚠</span>}
    </span>
  );
}

function ParCell({ row, onAccept, accepting, parEnabled }) {
  const hasSuggestion =
    parEnabled &&
    row.suggestedMinimumStock != null &&
    row.suggestedMinimumStock !== row.minimumStock;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-gray-600">{row.minimumStock || 0} {row.unit}</span>
      {hasSuggestion && (
        <button
          type="button"
          onClick={() => onAccept(row._id)}
          disabled={accepting}
          title={row.suggestedMinimumStockBasis || 'Brain suggestion'}
          className="inline-flex items-center gap-1 rounded-full border border-primary-200 bg-primary-50 px-2 py-0.5 text-xs font-medium text-primary-700 hover:bg-primary-100 disabled:opacity-60"
        >
          Brain: {row.suggestedMinimumStock} {row.unit}
          <span className="text-primary-500">· accept</span>
        </button>
      )}
    </div>
  );
}

function CurrentStockCell({ row, onSave, saving }) {
  const [value, setValue] = useState(String(row.currentStock ?? 0));
  const dirty = Number(value) !== row.currentStock;
  const belowPar = row.minimumStock > 0 && Number(value) < row.minimumStock;

  useEffect(() => { setValue(String(row.currentStock ?? 0)); }, [row.currentStock]);

  return (
    <div className="flex items-center gap-2">
      <input
        type="number"
        inputMode="decimal"
        className={NUM_INPUT}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => {
          if (dirty && Number.isFinite(Number(value))) onSave(row._id, Number(value));
        }}
        disabled={saving}
      />
      <span className={`text-xs ${belowPar ? 'font-semibold text-red-600' : 'text-gray-500'}`}>{row.unit}</span>
    </div>
  );
}

export default function InventoryTable({ restaurantId, rows, brainEnabled, parEnabled, onRefresh }) {
  // One request for the page; a row with no note of its own renders nothing.
  const { markFor } = useChotuStrip('inventory');
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState(null);
  const [acceptingId, setAcceptingId] = useState(null);
  const [bulkAccepting, setBulkAccepting] = useState(false);
  const [filter, setFilter] = useState('');
  const debounceRef = useRef(null);
  const socket = useSocket();

  // Live refresh on menu availability changes (SOLD OUT → affects linked dishes column).
  useEffect(() => {
    if (!socket || !restaurantId) return;
    const handler = () => onRefresh?.();
    socket.on('menu:availability_changed', handler);
    socket.on('inventory:par_accepted', handler);
    return () => {
      socket.off('menu:availability_changed', handler);
      socket.off('inventory:par_accepted', handler);
    };
  }, [socket, restaurantId, onRefresh]);

  const saveStock = (ingredientId, value) => {
    setSavingId(ingredientId);
    setError('');
    // Small debounce so rapid arrow-key edits coalesce.
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      adjustIngredientStock(restaurantId, ingredientId, value)
        .then(() => onRefresh?.())
        .catch((err) => setError(err.response?.data?.error || 'Save failed'))
        .finally(() => setSavingId(null));
    }, 150);
  };

  const acceptPar = (ingredientId) => {
    setAcceptingId(ingredientId);
    acceptSuggestedPar(restaurantId, ingredientId)
      .then(() => onRefresh?.())
      .catch((err) => setError(err.response?.data?.error || 'Accept failed'))
      .finally(() => setAcceptingId(null));
  };

  const acceptAll = () => {
    if (!confirm('Accept Brain-suggested par for every ingredient currently at par = 0?')) return;
    setBulkAccepting(true);
    acceptAllSuggestedPars(restaurantId, true)
      .then(() => onRefresh?.())
      .catch((err) => setError(err.response?.data?.error || 'Bulk accept failed'))
      .finally(() => setBulkAccepting(false));
  };

  const filtered = useMemo(() => {
    if (!filter) return rows;
    const q = filter.toLowerCase();
    return rows.filter((r) => r.name?.toLowerCase().includes(q) || r.category?.toLowerCase().includes(q));
  }, [rows, filter]);

  const unsetSuggestions = useMemo(
    () => rows.filter((r) => parEnabled && r.suggestedMinimumStock != null && (!r.minimumStock || r.minimumStock === 0)),
    [rows, parEnabled]
  );
  const showBulk = unsetSuggestions.length >= 5;

  return (
    <div className="space-y-3">
      {error && <Alert variant="danger">{error}</Alert>}

      {showBulk && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-900">
          <div>
            <strong>{unsetSuggestions.length} ingredients</strong> have no minimum set. The Brain has suggested par levels.
          </div>
          <Button size="sm" onClick={acceptAll} disabled={bulkAccepting}>
            {bulkAccepting ? 'Accepting…' : 'Accept all'}
          </Button>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <input
          type="text"
          placeholder="Filter ingredients…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="w-full max-w-xs rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
        <div className="text-xs text-gray-500">{filtered.length} of {rows.length}</div>
      </div>

      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50 text-left text-gray-600">
                <th className="px-4 py-3 font-medium">Ingredient</th>
                <th className="px-4 py-3 font-medium">Current</th>
                {brainEnabled && <th className="px-4 py-3 font-medium">Brain expected</th>}
                <th className="px-4 py-3 font-medium">Par</th>
                <th className="px-4 py-3 font-medium">Linked dishes</th>
                <th className="px-4 py-3 font-medium text-right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row._id} className="border-b border-gray-100 hover:bg-gray-50/60">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-gray-900">{row.name}</span>
                      {/* B8.1 (#217): nothing at all unless Chotu has a note about
                          THIS ingredient — which is almost every row, almost every day. */}
                      <ChotuMark note={markFor('ingredient', row._id)} />
                    </div>
                    <div className="text-xs text-gray-500">{row.category}</div>
                  </td>
                  <td className="px-4 py-3">
                    <CurrentStockCell row={row} onSave={saveStock} saving={savingId === row._id} />
                  </td>
                  {brainEnabled && (
                    <td className="px-4 py-3">
                      <BrainExpectedCell row={row} />
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <ParCell
                      row={row}
                      onAccept={acceptPar}
                      accepting={acceptingId === row._id}
                      parEnabled={parEnabled}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <LinkedDishesCell dishes={row.linkedDishes} />
                  </td>
                  <td className="px-4 py-3 text-right text-gray-600">₹{row.costPerUnit}</td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={brainEnabled ? 6 : 5} className="px-4 py-8 text-center text-gray-400">
                    No ingredients match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
