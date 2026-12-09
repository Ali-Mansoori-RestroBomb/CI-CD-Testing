// Name + phone capture with a type-ahead dropdown of existing customers.
// As the operator types (name OR number, 2+ chars), it queries /customers/search and
// shows matches; picking one fills both fields. Shared by the Fast POS header (md+) and
// the narrow capture row. Order-taking staff (incl. supervisor) can use it.
import { useState, useEffect, useRef } from 'react';
import axios from '../../../api/axiosInstance.js';

export default function CustomerAutocomplete({
  restaurantId, customerName, customerPhone, setCustomerName, setCustomerPhone, variant = 'row',
}) {
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const wrapRef = useRef(null);
  const skipRef = useRef(false); // don't re-query right after a pick

  useEffect(() => {
    if (skipRef.current) { skipRef.current = false; return; }
    const query = q.trim();
    if (!restaurantId || query.length < 2) { setSuggestions([]); setOpen(false); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      axios.get(`/restaurants/${restaurantId}/customers/search`, { params: { q: query } })
        .then(({ data }) => { if (cancelled) return; const items = data?.items || []; setSuggestions(items); setOpen(items.length > 0); })
        .catch(() => { if (!cancelled) { setSuggestions([]); setOpen(false); } });
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q, restaurantId]);

  useEffect(() => {
    const onDoc = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const pick = (c) => { skipRef.current = true; setCustomerName(c.name || ''); setCustomerPhone(c.phone || ''); setOpen(false); setSuggestions([]); };

  const header = variant === 'header';
  const nameCls = header
    ? 'h-9 w-32 border border-slate-200 rounded-lg px-2.5 text-sm text-slate-800 placeholder-slate-400 outline-none focus:border-blue-400'
    : 'flex-1 h-11 border border-slate-200 rounded-lg px-3 text-sm text-slate-800 placeholder-slate-400 outline-none focus:border-blue-400';
  const phoneCls = header
    ? 'h-9 w-28 border border-slate-200 rounded-lg px-2.5 text-sm text-slate-800 placeholder-slate-400 outline-none focus:border-blue-400'
    : 'flex-1 h-11 border border-slate-200 rounded-lg px-3 text-sm text-slate-800 placeholder-slate-400 outline-none focus:border-blue-400';

  return (
    <div ref={wrapRef} className={`relative flex ${header ? 'items-center gap-2 shrink-0' : 'gap-2 flex-1'}`}>
      <input
        className={nameCls}
        placeholder={header ? 'Name' : 'Customer name'}
        value={customerName}
        onChange={(e) => { setCustomerName(e.target.value); setQ(e.target.value); }}
        onFocus={() => { if (suggestions.length) setOpen(true); }}
        autoComplete="off"
        aria-label="Customer name"
      />
      <input
        className={phoneCls}
        placeholder={header ? 'Phone' : 'Mobile number'}
        value={customerPhone}
        onChange={(e) => { setCustomerPhone(e.target.value); setQ(e.target.value); }}
        onFocus={() => { if (suggestions.length) setOpen(true); }}
        inputMode="tel"
        autoComplete="off"
        aria-label="Mobile number"
      />
      {open && suggestions.length > 0 && (
        <ul
          role="listbox"
          aria-label="Matching customers"
          className="absolute z-50 top-full left-0 mt-1 w-72 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg"
        >
          {suggestions.map((c, i) => (
            <li key={`${c.phone}-${i}`}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); pick(c); }}
                className="w-full text-left px-3 py-2 hover:bg-slate-50 text-sm"
              >
                <span className="font-semibold text-slate-800">{c.name || '(no name)'}</span>
                <span className="text-slate-500"> · {c.phone}</span>
                {c.totalOrders ? <span className="text-slate-400 text-xs"> · {c.totalOrders} orders</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
