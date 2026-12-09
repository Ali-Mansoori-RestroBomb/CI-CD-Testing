import { useEffect, useMemo, useState, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import PrepSlotCard from '../../components/owner/PrepSlotCard.jsx';
import { useAuthStore } from '../../store/authStore.js';
import {
  activeSlots, sheetTotal, busiestSlot, topDish, maxQty, CONFIDENCE,
} from './prepSheet.js';

const todayKey = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local day

function StatTile({ label, value, sub }) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">{label}</div>
      <div className="mt-0.5 truncate text-xl font-black text-gray-900">{value}</div>
      {sub && <div className="truncate text-xs text-gray-400">{sub}</div>}
    </div>
  );
}

// The confidence key, in plain words with the same inline-SVG marks the rows use.
function LegendMark({ level }) {
  const color = level === 'high' ? '#059669' : level === 'medium' ? '#d97706' : '#9ca3af';
  return (
    <svg width="13" height="13" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="5" fill="none" stroke={color} strokeWidth="1.5" />
      {level === 'high' && <circle cx="6" cy="6" r="5" fill={color} />}
      {level === 'medium' && <path d="M6 1 A5 5 0 0 0 6 11 Z" fill={color} />}
    </svg>
  );
}

// Build a clean, hand-checkable printable sheet (separate window → no app chrome).
function printSheet(pred) {
  const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const slots = activeSlots(pred.predictions);
  const sections = slots.map((slot) => {
    const items = pred.predictions[slot];
    const rows = items.map((it) => (
      `<tr><td class="box">☐</td><td class="nm">${esc(it.name)}</td><td class="qty">${it.predicted_qty}</td><td class="u">servings</td></tr>`
    )).join('');
    const total = items.reduce((n, it) => n + (Number(it.predicted_qty) || 0), 0);
    return `<h2>${esc(slot)} <span class="ct">— make ${total} in total</span></h2>
      <table><tbody>${rows}</tbody></table>`;
  }).join('');
  const w = window.open('', '_blank', 'width=800,height=1000');
  if (!w) return;
  w.document.write(`<html><head><title>Prep Sheet — ${esc(pred.weekday)}</title><style>
    body{font-family:system-ui,sans-serif;color:#111;max-width:640px;margin:24px auto;padding:0 16px}
    h1{font-size:22px;margin:0}
    .meta{color:#555;font-size:13px;margin:2px 0 16px}
    h2{font-size:15px;margin:18px 0 4px;border-bottom:2px solid #111;padding-bottom:3px}
    h2 .ct{font-weight:400;color:#666;font-size:12px}
    table{width:100%;border-collapse:collapse}
    td{padding:6px 4px;border-bottom:1px solid #eee;font-size:14px}
    td.box{width:22px;font-size:18px;color:#999}
    td.qty{text-align:right;font-weight:800;font-variant-numeric:tabular-nums;width:44px}
    td.u{color:#888;font-size:11px;width:60px}
    @media print{@page{margin:14mm}}
  </style></head><body>
    <h1>Today's Prep Sheet</h1>
    <div class="meta">${esc(pred.weekday)} · based on your last ${pred.summary?.data_weeks} ${esc(pred.weekday)}s · +${pred.summary?.buffer_pct}% extra</div>
    ${sections}
  </body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
}

export default function PrepToday() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [pred, setPred] = useState(null);
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(() => new Set());

  const storeKey = restaurantId ? `prep_done_${restaurantId}_${todayKey()}` : null;

  useEffect(() => {
    if (!restaurantId) { setLoading(false); return undefined; }
    let mounted = true;
    setLoading(true);
    axios
      .get(`/restaurants/${restaurantId}/brain/prep-today`)
      .then((r) => { if (mounted) setPred(r.data); })
      .catch(() => { if (mounted) setPred(null); })
      .finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [restaurantId]);

  // Restore today's ticked-off items (survives refresh, resets next day).
  useEffect(() => {
    if (!storeKey) return;
    try {
      const saved = JSON.parse(localStorage.getItem(storeKey) || '[]');
      setDone(new Set(Array.isArray(saved) ? saved : []));
    } catch { setDone(new Set()); }
  }, [storeKey]);

  const toggle = useCallback((id) => {
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      if (storeKey) { try { localStorage.setItem(storeKey, JSON.stringify([...next])); } catch { /* quota — non-critical */ } }
      return next;
    });
  }, [storeKey]);

  const slots = useMemo(() => (pred ? activeSlots(pred.predictions) : []), [pred]);
  const total = useMemo(() => (pred ? sheetTotal(pred.predictions) : 0), [pred]);
  const busiest = useMemo(() => (pred ? busiestSlot(pred.predictions) : null), [pred]);
  const top = useMemo(() => (pred ? topDish(pred.predictions) : null), [pred]);
  const max = useMemo(() => (pred ? maxQty(pred.predictions) : 1), [pred]);
  const doneTotal = slots.reduce((n, s) => n + pred.predictions[s].filter((it) => done.has(it.id)).length, 0) ;
  const itemTotal = slots.reduce((n, s) => n + pred.predictions[s].length, 0);

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-6">
        {[1, 2, 3].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-gray-100" />)}
      </div>
    );
  }

  if (!pred) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <div className="rounded-2xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
          We couldn&apos;t build today&apos;s prep sheet right now. The prediction service may be offline — try again in a bit.
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      {/* Header — explains itself in plain words */}
      <header className="mb-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black tracking-tight text-gray-900">
              Today&apos;s Prep Sheet <span className="text-gray-400">· {pred.weekday}</span>
            </h1>
            <p className="mt-1 max-w-xl text-sm text-gray-500">
              How much to make today, based on your last {pred.summary?.data_weeks} {pred.weekday}s.
              We added {pred.summary?.buffer_pct}% extra so you don&apos;t run out.
            </p>
          </div>
          {slots.length > 0 && (
            <button
              type="button"
              onClick={() => printSheet(pred)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gray-900 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-gray-800"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z" />
              </svg>
              Print / Save PDF
            </button>
          )}
        </div>
      </header>

      {slots.length > 0 && (
        <>
          {/* At-a-glance summary — three plain tiles */}
          <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatTile label="Total to make" value={total} sub={`${itemTotal} dishes · ${doneTotal} prepped`} />
            <StatTile label="Busiest time" value={busiest || '—'} sub="most to prepare" />
            <StatTile label="Most in demand" value={top?.name || '—'} sub={top ? `make ${top.qty} · ${top.slot}` : ''} />
          </div>

          {/* What the marks mean — plain words, same SVG marks as the rows */}
          <div className="mb-5 flex flex-wrap gap-x-5 gap-y-1.5 rounded-xl border border-gray-100 bg-white px-4 py-3 text-xs text-gray-500">
            <span className="font-semibold text-gray-600">How sure we are:</span>
            {['high', 'medium', 'low'].map((lvl) => (
              <span key={lvl} className="inline-flex items-center gap-1.5">
                <LegendMark level={lvl} />
                <span className="font-medium text-gray-700">{CONFIDENCE[lvl].label}</span>
                <span className="text-gray-400">— {CONFIDENCE[lvl].hint}</span>
              </span>
            ))}
          </div>

          <div className="space-y-4">
            {slots.map((slot) => (
              <PrepSlotCard
                key={slot}
                slot={slot}
                items={pred.predictions[slot]}
                weekday={pred.weekday}
                maxQty={max}
                doneSet={done}
                onToggle={toggle}
              />
            ))}
          </div>
        </>
      )}

      {slots.length === 0 && (
        <div className="rounded-2xl border border-gray-200 bg-white p-10 text-center">
          <p className="text-sm text-gray-500">
            Not enough order history yet to predict today. Check back after a few more busy days —
            once there&apos;s a pattern, we&apos;ll tell you exactly how much to make.
          </p>
        </div>
      )}

      <p className="mt-6 text-center text-xs text-gray-400">Powered by RestroBomb Brain</p>
    </div>
  );
}
