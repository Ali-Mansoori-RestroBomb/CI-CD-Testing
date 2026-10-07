import { useState } from 'react';
import AddItemPicker from '../purchasing/AddItemPicker.jsx';
import NewIngredientInline from './NewIngredientInline.jsx';

const matched = (patch) => ({ ...patch, match: { status: 'matched', confidence: null, by: 'user' } });

/** How a bill line maps to stock, and the one-tap fixes (spec §7 step 6). */
export default function MatchChip({ rid, supplierId, line, onPatch, readOnly }) {
  const [mode, setMode] = useState(null); // 'pick' | 'new'
  const status = line.match?.status || 'matched';
  if (readOnly) return null;
  const picker = mode === 'pick' && (
    <div className="mt-2">
      <AddItemPicker rid={rid} supplierId={supplierId} excludeIds={[]}
                     onPick={(p) => { setMode(null); onPatch(matched({ ingredientId: p.ingredientId, ingredientName: p.name, ingredientUnit: p.unit, packSize: '' })); }} />
    </div>
  );
  const ignore = () => onPatch({ match: { status: 'ignored', confidence: null, by: 'user' } });
  if (status === 'matched') {
    // An auto-match can be wrong; let the person correct it here (F3).
    return (
      <div className="mt-1">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800">Matched</span>
          <button type="button" onClick={() => setMode(mode === 'pick' ? null : 'pick')} className="min-h-[36px] rounded border px-2">Change</button>
          <button type="button" onClick={ignore} className="min-h-[36px] rounded border px-2">Not stock</button>
        </div>
        {picker}
      </div>
    );
  }
  if (status === 'ignored') {
    return (
      <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
        <span className="rounded-full bg-slate-100 px-2 py-0.5">Not stock</span>
        <button type="button" onClick={() => onPatch({ match: { status: line.ingredientId ? 'matched' : 'unmatched', confidence: null, by: 'user' } })} className="min-h-[36px] underline">Undo</button>
      </div>
    );
  }
  return (
    <div className="mt-1">
      {status === 'suggested' ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">Check this</span>
          <button type="button" onClick={() => onPatch(matched({}))} className="min-h-[36px] rounded border border-emerald-300 px-2">Yes, it is {line.ingredientName}</button>
          <button type="button" onClick={() => setMode('pick')} className="min-h-[36px] rounded border px-2">Pick item</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-red-50 px-2 py-0.5 text-red-800">Not matched</span>
          <button type="button" onClick={() => setMode('pick')} className="min-h-[36px] rounded border px-2">Pick item</button>
          <button type="button" onClick={() => setMode('new')} className="min-h-[36px] rounded border px-2">New item</button>
          <button type="button" onClick={ignore} className="min-h-[36px] rounded border px-2">Not stock</button>
        </div>
      )}
      {picker}
      {mode === 'new' && (
        <NewIngredientInline rid={rid} line={line}
                             onCancel={() => setMode(null)} onCreated={(patch) => { setMode(null); onPatch(matched({ ...patch, packSize: '' })); }} />
      )}
    </div>
  );
}
