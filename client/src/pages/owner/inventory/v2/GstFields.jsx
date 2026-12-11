const RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];

/**
 * HSN code + GST rate for an ingredient (spec 2026-10-05 §8, items #8/#9).
 * Controlled: `value` is { hsnCode, gstRatePercent }, `onChange` gets the next
 * value. `suggestion` comes from GET /gst/suggest and is offered, never forced.
 */
export default function GstFields({ value, onChange, suggestion }) {
  const v = { hsnCode: value?.hsnCode ?? '', gstRatePercent: value?.gstRatePercent ?? null };
  const differs = suggestion && (suggestion.ratePercent !== v.gstRatePercent || suggestion.hsnCode !== v.hsnCode);
  return (
    <div className="mt-3 rounded-lg border border-slate-200 p-3">
      <p className="text-xs font-medium text-slate-600">GST on purchases</p>
      <div className="mt-2 flex gap-2">
        <label className="flex-1 text-xs text-slate-600">
          HSN code
          <input aria-label="HSN code" inputMode="numeric" maxLength={8} value={v.hsnCode}
            onChange={(e) => onChange({ ...v, hsnCode: e.target.value.replace(/\D/g, '') })}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm" />
        </label>
        <label className="flex-1 text-xs text-slate-600">
          GST rate
          <select aria-label="GST rate" value={v.gstRatePercent === null ? '' : String(v.gstRatePercent)}
            onChange={(e) => onChange({ ...v, gstRatePercent: e.target.value === '' ? null : Number(e.target.value) })}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm">
            <option value="">Not set</option>
            {RATES.map((r) => <option key={r} value={String(r)}>{r}%</option>)}
          </select>
        </label>
      </div>
      {differs && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2 py-1.5">
          <p className="text-xs text-slate-600">
            Suggested: {suggestion.ratePercent}% · HSN {suggestion.hsnCode} — {suggestion.description}
            {suggestion.note ? ` (${suggestion.note})` : ''}
          </p>
          <button type="button" onClick={() => onChange({ hsnCode: suggestion.hsnCode, gstRatePercent: suggestion.ratePercent })}
            className="shrink-0 text-xs font-medium text-orange-600">Use suggestion</button>
        </div>
      )}
      <p className="mt-1 text-[11px] text-slate-400">A rate printed on a supplier&apos;s bill always wins on that bill.</p>
    </div>
  );
}
