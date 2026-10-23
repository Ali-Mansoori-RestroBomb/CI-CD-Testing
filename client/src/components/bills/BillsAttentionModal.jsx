import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { canAccessNavPath } from '../../config/modules.js';
import { billsAttention, billsApiFor } from '../../api/bills.js';
import Button from '../ui/Button.jsx';
import Badge from '../ui/Badge.jsx';
import OccurrenceSheet from '../../pages/owner/bills/OccurrenceSheet.jsx';
import { STATE_LABEL, STATE_VARIANT, dueText, inr } from '../../pages/owner/bills/billState.js';

const SNOOZE_KEY = 'rb-bills-popup-snoozed';
const TITLE_ID = 'bills-attention-title';

// sessionStorage can throw (private mode, blocked site data); the popup then
// still works, it just can't stay snoozed across a reload.
function isSnoozed() {
  try { return !!sessionStorage.getItem(SNOOZE_KEY); } catch { return false; }
}
function snooze() {
  try { sessionStorage.setItem(SNOOZE_KEY, '1'); } catch { /* ignore */ }
}

/**
 * Dashboard-only popup listing bills that are overdue or due within 3 days.
 * Owners, managers and custom roles holding the `bills` module see it, and only
 * on outlets with the utilityBills flag. "Remind me later" snoozes it for this tab.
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

  useEffect(() => {
    if (!eligible || isSnoozed()) return undefined;
    let live = true;
    billsAttention(rid)
      .then((res) => {
        if (!live) return;
        setRows(res?.rows || []);
        setTodayYmd(res?.todayYmd || null);
        setOpen((res?.rows || []).length > 0);
      })
      .catch(() => {});
    return () => { live = false; };
  }, [eligible, rid]);

  const later = useCallback(() => { snooze(); setSelected(null); setOpen(false); }, []);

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
        setOpen(fresh.length > 0);
      })
      .catch(() => {});
  };

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40" aria-hidden onClick={later} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby={TITLE_ID}>
        <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
          <h2 id={TITLE_ID} className="text-base font-bold text-gray-900">Bills need attention</h2>
          <ul className="mt-3 divide-y divide-gray-100">
            {sorted.map((r) => (
              <li key={r._id} data-bill-row={r.billName} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-gray-900">{r.billName}</p>
                  <p className="text-xs text-gray-500">{inr(r.amount)}{dueText(r, todayYmd) ? ` · ${dueText(r, todayYmd)}` : ''}</p>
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
