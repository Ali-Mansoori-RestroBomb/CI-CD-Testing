/**
 * PaymentCallback — the return page for redirect-flow gateways (PhonePe v2).
 * The customer's phone lands here after the hosted checkout. We reconcile the
 * payment via the server status endpoint (confirmPaymentStatus), flip the
 * self-order wallet entry to PAID, and route back to the order/menu view.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { confirmPaymentStatus } from '../../api.js';
import { loadPendingPayment, clearPendingPayment } from '../../layouts/pwaPay.js';
import { updateOrderStatus } from '../../selfOrderWallet.js';

const MAX_POLLS = 5;
const POLL_MS = 2500;

function Spinner() {
  return (
    <svg className="h-8 w-8 animate-spin text-gray-400" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8V0C5.4 0 0 5.4 0 12h4z" />
    </svg>
  );
}

export default function PaymentCallback() {
  const navigate = useNavigate();
  const [state, setState] = useState('checking'); // checking | paid | pending | failed
  const pollsRef = useRef(0);

  useEffect(() => {
    const pending = loadPendingPayment();
    if (!pending?.restaurantId || !pending?.orderId) {
      setState('failed');
      return;
    }

    let timer;
    let cancelled = false;

    const goToOrder = () => {
      const path = pending.tableToken
        ? `/r/${pending.restaurantId}/counter/${pending.tableToken}`
        : `/r/${pending.restaurantId}`;
      navigate(path, { replace: true });
    };

    const tick = async () => {
      pollsRef.current += 1;
      let res = null;
      try {
        res = await confirmPaymentStatus(pending.restaurantId, pending.orderId);
      } catch { /* keep trying until MAX_POLLS */ }
      if (cancelled) return;

      if (res?.status === 'paid') {
        updateOrderStatus(pending.restaurantId, pending.orderId, { paymentStatus: 'paid' });
        clearPendingPayment();
        setState('paid');
        setTimeout(goToOrder, 1200);
        return;
      }
      if (res?.status === 'failed') {
        clearPendingPayment();
        setState('failed');
        return;
      }
      if (pollsRef.current >= MAX_POLLS) {
        setState('pending'); // leave the pending record so the wallet keeps polling
        return;
      }
      timer = setTimeout(tick, POLL_MS);
    };

    tick();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [navigate]);

  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center gap-4 bg-gray-50 px-6 text-center">
      {state === 'checking' && (<><Spinner /><p className="text-gray-600">Confirming your payment…</p></>)}
      {state === 'paid' && (<p className="text-lg font-semibold text-green-700">Payment received ✓</p>)}
      {state === 'pending' && (
        <>
          <p className="text-gray-700">Still confirming your payment.</p>
          <p className="text-sm text-gray-500">You can check "My orders" — it will update automatically.</p>
        </>
      )}
      {state === 'failed' && (
        <>
          <p className="text-lg font-semibold text-gray-800">Payment not completed</p>
          <p className="text-sm text-gray-500">No charge was confirmed. You can try again or pay at the counter.</p>
        </>
      )}
    </div>
  );
}
