/**
 * "What needs you today" — the Advisor card. Ranked, actionable nudges surfaced by
 * Sling's advisor endpoint (stock, offers, complaints, etc). Each item can carry a
 * one-tap `action` that reuses the Phase-2 confirm write path
 * (`POST /brain/ask/confirm`). Renders nothing for low-signal restaurants.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAdvisor, confirmAdvisorAction } from '../../api/brain.js';

const MAX_ITEMS = 5;
const TOAST_MS = 4000;

const SEVERITY_DOT = {
  high: 'bg-rose-500',
  medium: 'bg-amber-500',
  low: 'bg-gray-300',
};

function SeverityDot({ severity }) {
  return (
    <span
      className={`mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${SEVERITY_DOT[severity] || SEVERITY_DOT.low}`}
      aria-hidden="true"
    />
  );
}

function SparkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5 shrink-0 text-primary-600" aria-hidden="true">
      <path
        d="M12 3v3m0 12v3m9-9h-3M6 12H3m14.24-6.24-2.12 2.12M8.88 15.12l-2.12 2.12m0-12.48 2.12 2.12m6.24 6.24 2.12 2.12"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true">
      <path
        d="M5 13l4 4L19 7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function InsightIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 shrink-0 text-primary-500" aria-hidden="true">
      <path
        d="M12 3a5 5 0 0 0-3 9v2h6v-2a5 5 0 0 0-3-9Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M10 17.5h4M10.5 20h3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export default function AdvisorCard({ restaurantId }) {
  const [items, setItems] = useState([]);
  const [acknowledgments, setAcknowledgments] = useState([]);
  const [awareness, setAwareness] = useState(null);
  const [loading, setLoading] = useState(true);
  const [rowState, setRowState] = useState({}); // id -> { status: 'pending' | 'error', message }
  const [toast, setToast] = useState(null); // { type: 'success' | 'error', message }
  const toastTimer = useRef(null);

  useEffect(() => {
    if (!restaurantId) return undefined;
    let mounted = true;
    setLoading(true);
    fetchAdvisor(restaurantId)
      .then((data) => {
        if (!mounted) return;
        setItems(Array.isArray(data?.items) ? data.items : []);
        setAcknowledgments(Array.isArray(data?.acknowledgments) ? data.acknowledgments : []);
        setAwareness(data?.awareness || null);
      })
      .catch(() => {
        if (!mounted) return;
        setItems([]);
        setAcknowledgments([]);
        setAwareness(null);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => { mounted = false; };
  }, [restaurantId]);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const showToast = useCallback((next) => {
    setToast(next);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  const handleAction = useCallback(async (item) => {
    setRowState((prev) => ({ ...prev, [item.id]: { status: 'pending' } }));
    try {
      await confirmAdvisorAction(restaurantId, item.action);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      setRowState((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      showToast({ type: 'success', message: `Done — ${item.action.label}` });
    } catch (err) {
      const message = err?.response?.data?.error || 'Could not complete this action';
      setRowState((prev) => ({ ...prev, [item.id]: { status: 'error', message } }));
      showToast({ type: 'error', message });
    }
  }, [restaurantId, showToast]);

  if (loading || (items.length === 0 && acknowledgments.length === 0 && !awareness?.summary)) return null;

  const visible = items.slice(0, MAX_ITEMS);

  return (
    <section className="mb-8 rounded-2xl border border-primary-100 bg-primary-50/40 p-4">
      {awareness?.summary && (
        <p className="mb-3 flex items-start gap-1.5 text-xs text-gray-500">
          <InsightIcon />
          <span>
            <span className="font-medium text-gray-600">Sling ne seekha:</span> {awareness.summary}
          </span>
        </p>
      )}

      <header className="mb-3 flex items-center gap-2">
        <SparkIcon />
        <div>
          <h2 className="text-sm font-semibold text-gray-900">What needs you today</h2>
          {visible.length > 0 && (
            <p className="text-xs text-gray-500">
              Top {visible.length} thing{visible.length !== 1 ? 's' : ''} worth a look
            </p>
          )}
        </div>
      </header>

      {acknowledgments.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {acknowledgments.map((ack, i) => (
            <li
              // eslint-disable-next-line react/no-array-index-key
              key={i}
              className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
            >
              <CheckIcon />
              <span>{ack}</span>
            </li>
          ))}
        </ul>
      )}

      <ul className="space-y-2">
        {visible.map((item) => {
          const state = rowState[item.id];
          const isPending = state?.status === 'pending';
          return (
            <li
              key={item.id}
              className="flex items-start justify-between gap-3 rounded-xl bg-white px-3 py-2.5"
            >
              <div className="flex min-w-0 items-start gap-2">
                <SeverityDot severity={item.severity} />
                <p className="text-sm text-gray-800">{item.title}</p>
              </div>
              {item.action?.tool && (
                <div className="shrink-0 text-right">
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleAction(item)}
                    className="whitespace-nowrap rounded-lg border border-primary-200 bg-primary-50 px-3 py-1.5 text-xs font-medium text-primary-700 hover:bg-primary-100 disabled:opacity-60"
                  >
                    {isPending ? 'Working…' : item.action.label}
                  </button>
                  {state?.status === 'error' && (
                    <p className="mt-1 text-[11px] text-rose-600">{state.message}</p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {toast && (
        <p className={`mt-3 text-xs ${toast.type === 'success' ? 'text-emerald-700' : 'text-rose-600'}`}>
          {toast.message}
        </p>
      )}
    </section>
  );
}
