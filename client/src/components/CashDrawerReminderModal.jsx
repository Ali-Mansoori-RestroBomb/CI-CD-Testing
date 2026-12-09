/**
 * CashDrawerReminderModal — a proper on-screen popup (not a browser alert) that
 * prompts the owner/manager/cashier to OPEN or CLOSE the cash register drawer.
 *
 * OPEN  — the outlet is open (per operating hours) with no drawer running, or the
 *         first order of the day just arrived with no drawer. → "Open drawer".
 * CLOSE — a drawer is still open after the outlet closed, or left open past the
 *         end of its business day. → "Close & reconcile".
 *
 * Gated on the shiftReports plan feature + settings.cashRegister.remindersEnabled,
 * and the register-handling roles. Dismissals are per (outlet, business-day, type)
 * in localStorage so it nags at most once each per day. Re-checks on mount, every
 * 5 min, and on a new order (socket order:new).
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSocket } from '../hooks/useSocket.js';
import { getCurrentShift } from '../api/cashRegister.js';
import { hasPlanFeature } from '../config/plans.js';
import { isRestaurantOpen, businessToday } from '../utils/businessDay.js';

const REGISTER_ROLES = ['owner', 'manager', 'cashier'];

function DrawerIcon({ className }) {
  return (
    <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 10h18" />
      <path d="M10 14h4" />
    </svg>
  );
}

export default function CashDrawerReminderModal({ restaurant, userRole }) {
  const navigate = useNavigate();
  const socket = useSocket();
  const [reminder, setReminder] = useState(null); // 'open' | 'close' | null
  const [rolledOver, setRolledOver] = useState(false); // why 'close' fired: drawer from an earlier day
  const drawerOpenRef = useRef(false); // once a drawer is known open, order:new stops re-fetching

  const enabled =
    !!restaurant &&
    hasPlanFeature(restaurant, 'shiftReports') &&
    restaurant?.settings?.cashRegister?.remindersEnabled !== false &&
    REGISTER_ROLES.includes(userRole);

  const dismissKey = (type, day) => `cashDrawerReminder:${restaurant?._id}:${day}:${type}`;
  const dismissed = (type, day) => {
    try { return localStorage.getItem(dismissKey(type, day)) != null; } catch { return false; }
  };

  const evaluate = useCallback(async () => {
    if (!enabled) { setReminder(null); return; }
    const day = businessToday(restaurant);
    const openNow = isRestaurantOpen(restaurant);

    let data;
    try { ({ data } = await getCurrentShift(restaurant._id)); } catch { return; }
    const hasDrawer = data?.open === true;
    drawerOpenRef.current = hasDrawer;

    if (hasDrawer) {
      // CLOSE: outlet closed with drawer still open, OR drawer left open past its business day.
      const openedDay = data.openedAt ? businessToday(restaurant, new Date(data.openedAt)) : day;
      const wasRolledOver = openedDay !== day;
      setRolledOver(wasRolledOver);
      setReminder((!openNow || wasRolledOver) && !dismissed('close', day) ? 'close' : null);
      return;
    }
    // OPEN: no drawer running while the outlet is open (or an order just arrived).
    setReminder(openNow && !dismissed('open', day) ? 'open' : null);
  }, [enabled, restaurant]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!enabled) { setReminder(null); return; }
    evaluate();
    const iv = setInterval(evaluate, 5 * 60 * 1000);
    return () => clearInterval(iv);
  }, [enabled, evaluate]);

  // First-order trigger — re-check when a new order comes in.
  useEffect(() => {
    if (!socket || !enabled) return;
    // Only the FIRST-order-without-a-drawer case needs this; once a drawer is open,
    // the 5-min interval handles the close reminder — don't re-fetch on every order.
    const onNew = () => { if (!drawerOpenRef.current) evaluate(); };
    socket.on('order:new', onNew);
    return () => socket.off('order:new', onNew);
  }, [socket, enabled, evaluate]);

  if (!reminder) return null;

  const isOpen = reminder === 'open';
  const dismiss = () => {
    try { localStorage.setItem(dismissKey(reminder, businessToday(restaurant)), '1'); } catch { /* ignore */ }
    setReminder(null);
  };
  const goToRegister = () => { setReminder(null); navigate('/cash-register'); };

  return (
    <>
      <div
        className="fixed inset-0 z-[102] flex items-center justify-center bg-black/40 p-4"
        onClick={dismiss}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cash-drawer-reminder-title"
      >
        <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-start gap-3">
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${isOpen ? 'bg-blue-50 text-blue-600' : 'bg-amber-50 text-amber-600'}`}>
              <DrawerIcon className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 id="cash-drawer-reminder-title" className="text-base font-bold text-gray-900">
                {isOpen ? 'Open your cash register' : rolledOver ? "Yesterday's register is still open" : 'Close your cash register'}
              </h2>
              <p className="mt-1 text-sm text-gray-600">
                {isOpen
                  ? `${restaurant?.name || 'Your outlet'} is open and orders are coming in, but no register drawer is running. Open it so the day's cash is tracked.`
                  : rolledOver
                    ? "The drawer opened on a previous day was never closed. Close it to reconcile that day's cash before today's sales start mixing in."
                    : "You've closed for the day and the register drawer is still open. Close it to reconcile the day's cash."}
              </p>
            </div>
          </div>
          <div className="mt-5 flex gap-2">
            <button
              onClick={dismiss}
              className="flex-1 rounded-lg border border-gray-200 py-2.5 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-50"
            >
              Not now
            </button>
            <button
              onClick={goToRegister}
              className={`flex-1 rounded-lg py-2.5 text-sm font-bold text-white transition-colors ${isOpen ? 'bg-blue-600 hover:bg-blue-700' : 'bg-amber-600 hover:bg-amber-700'}`}
            >
              {isOpen ? 'Open drawer' : 'Close & reconcile'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
