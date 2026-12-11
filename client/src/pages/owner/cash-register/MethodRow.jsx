import { useState } from 'react';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

const PREVIEW_COUNT = 8;

/**
 * A payment-method row for the drawer panels: label + order-count badge + amount,
 * tap-to-expand into the items sold on that method, with an optional discount line.
 * `method` = { count, amount, discount, items: [{ name, qty, revenue }] }.
 *
 * The list shows the busiest few and then SAYS how many it is holding back. It used
 * to stop at eight with no indication — on a real shift that silently hid 15 of 23
 * cash items, so an owner reconciling the drawer saw a list that looked complete and
 * did not contain what they had sold.
 */
export default function MethodRow({ label, method, sign, tone, showDiscount = true }) {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const m = method || { count: 0, amount: 0, discount: 0, items: [] };
  const items = m.items || [];
  const hasDetail = items.length > 0;
  const signCls = tone === 'add' ? 'text-emerald-600' : 'text-gray-400';
  return (
    <div className="py-2 text-sm">
      <button
        type="button"
        disabled={!hasDetail}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between text-left ${hasDetail ? 'cursor-pointer' : 'cursor-default'}`}
      >
        <span className="flex items-center gap-2 text-gray-600">
          {sign && <span className={`font-semibold ${signCls}`}>{sign}</span>}
          {label}
          <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-gray-500">
            {m.count} ord
          </span>
          {hasDetail && (
            <svg
              width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
              className={`text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
              aria-hidden="true"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          )}
        </span>
        <span className="tabular-nums font-medium text-gray-900">{money(m.amount)}</span>
      </button>

      {showDiscount && m.discount > 0 && (
        <div className="flex items-center justify-between pt-1 text-xs text-gray-400">
          <span>discount given</span>
          <span className="tabular-nums">−{money(m.discount)}</span>
        </div>
      )}

      {open && hasDetail && (
        <ul className="mt-1.5 space-y-1 rounded-lg bg-gray-50 px-3 py-2">
          {(showAll ? items : items.slice(0, PREVIEW_COUNT)).map((it) => (
            <li key={it.name} className="flex items-center justify-between text-xs text-gray-600">
              <span className="truncate pr-2">
                {it.name} <span className="text-gray-400">×{it.qty}</span>
              </span>
              <span className="tabular-nums text-gray-500">{money(it.revenue)}</span>
            </li>
          ))}
          {items.length > PREVIEW_COUNT && (
            <li>
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="mt-0.5 text-xs font-semibold text-blue-600 hover:text-blue-800"
              >
                {showAll
                  ? 'Show fewer'
                  : `Show all ${items.length} items (${items.length - PREVIEW_COUNT} more)`}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
