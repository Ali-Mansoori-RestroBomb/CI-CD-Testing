import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { canAccessNavPath } from '../../config/modules.js';
import { billsAttention, billsApiFor } from '../../api/bills.js';
import Button from '../ui/Button.jsx';
import Badge from '../ui/Badge.jsx';
import OccurrenceSheet from '../../pages/owner/bills/OccurrenceSheet.jsx';
import { STATE_LABEL, STATE_VARIANT, dueText, inr } from '../../pages/owner/bills/billState.js';

const TITLE_ID = 'bills-attention-title';

const dueLabel = (ymd) => {
  const [y, m, d] = String(ymd || '').slice(0, 10).split('-').map(Number);
  if (!y) return '';
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

/**
 * Dashboard-only popup listing bills that are overdue or due within 3 days.
 * Owners, managers and custom roles holding the `bills` module see it, and only
 * on outlets with the utilityBills flag. "Remind me later" hides it until the next dashboard open or reload
 * (component state only, deliberately not persisted).
 */
export default function BillsAttentionModal() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const rid = user?.restaurantId;
  const role = user?.role;
  const eligible = !!restaurant?.flags?.utilityBills && !!rid && (
    role === 'owner' || role === 'manager'
    || (role === 'custom' && canAccessNavPath(user?.permissions, '/bills', { strict: true }))
  );

  const [rows, setRows] = useState([]);
  const [todayYmd, setTodayYmd] = useState(null);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const snoozed = useRef(false);
  const panelRef = useRef(null);

  useEffect(() => {
    if (!eligible) return undefined;
    let live = true;
    billsAttention(rid)
      .then((res) => {
        if (!live) return;
        setRows(res?.rows || []);
        setTodayYmd(res?.todayYmd || null);
        setOpen((res?.rows || []).length > 0 && !snoozed.current);
      })
      .catch(() => {});
    return () => { live = false; };
  }, [eligible, rid]);

  const later = useCallback(() => { snoozed.current = true; setSelected(null); setOpen(false); }, []);

  useEffect(() => { if (open && !selected) panelRef.current?.focus(); }, [open, selected]);

  useEffect(() => {
    if (!open || selected) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') later(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, selected, later]);

  const sorted = useMemo(() => [...rows].sort((a, b) => {
    const rank = (r) => (r.state === 'overdue' ? 0 : 1);
    return rank(a) - rank(b) || String(a.dueDate).localeCompare(String(b.dueDate));
  }), [rows]);

  const api = useMemo(() => billsApiFor(rid), [rid]);

  if (!open || sorted.length === 0) return null;

  const onDone = (r) => {
    const done = selected;
    setSelected(null);
    if (r?.closeOnly || !done) return;
    // Paid, skipped or edited: drop the row, then re-read so a bill that is
    // still due after an edit comes back.
    const left = rows.filter((x) => x._id !== done._id);
    setRows(left);
    if (left.length === 0) setOpen(false);
    billsAttention(rid)
      .then((res) => {
        const fresh = res?.rows || [];
        setRows(fresh);
        if (res?.todayYmd) setTodayYmd(res.todayYmd);
        setOpen(fresh.length > 0 && !snoozed.current);
      })
      .catch(() => {});
  };

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
        onClick={(e) => { if (e.target === e.currentTarget) later(); }}
        role="dialog" aria-modal="true" aria-labelledby={TITLE_ID}>
        <div ref={panelRef} tabIndex={-1} className="max-h-[85vh] w-full outline-none max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
          <h2 id={TITLE_ID} className="text-base font-bold text-gray-900">Bills need attention</h2>
          <ul className="mt-3 divide-y divide-gray-100">
            {sorted.map((r) => (
              <li key={r._id} data-bill-row={r.billName} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-gray-900">{r.billName}</p>
                  <p className="text-xs text-gray-500">{[inr(r.amount), dueLabel(r.dueDate), dueText(r, todayYmd)].filter(Boolean).join(' · ')}</p>
                  <Badge variant={STATE_VARIANT[r.state] || 'neutral'}>{STATE_LABEL[r.state] || r.state}</Badge>
                </div>
                <Button onClick={() => setSelected(r)}>Mark paid</Button>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex justify-end">
            <Button variant="ghost" onClick={later}>Remind me later</Button>
          </div>
        </div>
      </div>
      {selected && (
        <OccurrenceSheet occurrence={selected} role={role} api={api} todayYmd={todayYmd || undefined} onDone={onDone} />
      )}
    </>
  );
}
