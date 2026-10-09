import { useEffect, useRef, useState } from 'react';
import * as api from '../../../api/supportChat.js';

const ageMin = (ms) => Math.max(0, Math.round((ms || 0) / 60000));
const ageOf = (r) => (r.createdAt ? Date.now() - new Date(r.createdAt).getTime() : r.ageMs);

function Summary({ r }) {
  return (
    <p className="text-xs text-gray-500">
      {r.category?.replace(/_/g, ' ')} · {r.priority} · {ageMin(ageOf(r))} min
    </p>
  );
}

/**
 * Open rows carry subject + preview (triage). Claimed-by-others rows render the
 * summary fields ONLY — restaurant, category, priority, claimant, age, status — and
 * must never print a body, preview, subject or contact even if one is present on the row.
 */
export default function PoolColumn({ pool, stale, onClaimed, onGone, onRefresh }) {
  const [notice, setNotice] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const [busy, setBusy] = useState(null);
  const open = [...pool.open].sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
  const tech = pool.online.filter((a) => a.role === 'support').length;
  const sales = pool.online.filter((a) => a.role === 'sales').length;

  // Column-level, not per row: a 409 drops the row, and a notice inside it would go with it.
  const flash = (text) => {
    setNotice(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(''), 3000);
  };

  const claim = async (id) => {
    setBusy(id);
    try {
      const res = await api.claimTicket(id);
      onClaimed(res.ticket);
    } catch (err) {
      if (err?.response?.status === 409) {
        const who = err.response.data?.claimedByName;
        flash(who ? `Claimed by ${who}` : (err.response.data?.error || 'Already taken'));
        onGone?.(id);
        onRefresh?.();
      } else flash(err?.response?.data?.error || 'Could not claim');
    } finally { setBusy(null); }
  };

  return (
    <section className="flex min-h-0 flex-col rounded-lg border bg-white" aria-label="Pool">
      <h2 className="border-b px-3 py-2 text-sm font-medium">
        {pool.online.length} admins online ({tech} Tech, {sales} Sales)
      </h2>
      {notice && <p role="status" className="bg-amber-50 px-3 py-1 text-xs text-amber-800">{notice}</p>}
      <div className="flex-1 space-y-2 overflow-y-auto p-2">
        {open.length === 0 && <p className="p-2 text-xs text-gray-500">No chats waiting.</p>}
        {open.map((r) => (
          <div key={r._id} data-row={r._id}
            className={`rounded border p-2 ${stale.has(r._id) ? 'border-red-400 bg-red-50' : 'border-gray-200'}`}>
            <p className="text-sm font-medium" data-testid="pool-name">{r.restaurantName || 'Restaurant'}</p>
            <Summary r={r} />
            {r.subject && <p className="mt-1 text-xs text-gray-800">{r.subject}</p>}
            {r.lastMessagePreview && <p className="truncate text-xs text-gray-500">{r.lastMessagePreview}</p>}
            <div className="mt-1 flex items-center gap-2">
              <button type="button" disabled={busy === r._id} onClick={() => claim(r._id)}
                className="rounded bg-indigo-600 px-2 py-1 text-xs text-white disabled:opacity-50">Claim</button>
            </div>
          </div>
        ))}
        {pool.claimedByOthers.length > 0 && <p className="px-1 pt-2 text-[11px] uppercase tracking-wide text-gray-400">With other admins</p>}
        {pool.claimedByOthers.map((r) => (
          <div key={r._id} data-row={r._id} className="rounded border border-gray-200 p-2 opacity-60">
            <p className="text-sm font-medium">{r.restaurantName || 'Restaurant'}</p>
            <Summary r={r} />
            <p className="text-xs text-gray-600">Claimed by {r.claimedByName || 'another admin'} · {r.status}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
