// PrintFailureBanner — a red bar per printer that has stopped printing, with
// one-tap Reprint once it is back.
//
// Why: on 2026-09-19 Jalaram's main kitchen printer failed every KOT for ~9
// hours (159 tickets) and nobody noticed — the failures were recorded on the
// server and shown to no one.
//
// Behind `restaurant.flags.printFailureAlerts`. While it is off this renders
// nothing, opens no socket and makes no request (the inner component, which
// owns all of that, is never mounted).
//
// Data: GET /restaurants/:rid/print-jobs/unresolved on mount and on every
// socket (re)connect, then live `print:failed` / `print:ok` from the staff room.
// Reprint and Dismiss post that printer's job ids; the server reprints each at
// most once however many staff tap it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from '../api/axiosInstance.js';
import { useAuthStore } from '../store/authStore.js';
import { useSocket } from '../hooks/useSocket.js';
import { useRestaurant } from '../context/RestaurantContext.jsx';

/** Roles the server lets list but not reprint/dismiss (requirePosPunch excludes them). */
const LIST_ONLY_ROLES = new Set(['kitchen']);

/**
 * Plain-words version of an agent's error. The raw text stays available as a
 * tooltip — whoever fixes the printer wants it verbatim.
 * @param {string} raw
 */
export function humanPrintError(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'print error';
  if (/LAN printer connection (timeout|timed out)|ETIMEDOUT/i.test(s)) {
    return 'printer not reachable (off, unplugged or off the network)';
  }
  if (/ECONNREFUSED/i.test(s)) {
    const ip = /ECONNREFUSED\s+(\d{1,3}(?:\.\d{1,3}){3})/i.exec(s)?.[1];
    return ip
      ? `another device is using the printer's network address (${ip}) — the printer's IP has changed`
      : "another device is using the printer's network address — the printer's IP has changed";
  }
  if (/bluetooth|broken pipe|EPIPE/i.test(s)) return 'printer connection dropped';
  return s;
}

/**
 * What staff call a printer, with its routing key in brackets so whoever opens
 * Settings can find it: `bill` → "Bill printer (bill)", `kot-kitchen` →
 * "Kitchen printer (kot-kitchen)", `area-ac-1` → "ac-1 printer (area-ac-1)".
 * @param {string} key
 */
export function printerLabel(key) {
  const k = String(key || 'bill');
  let name;
  if (k === 'bill') name = 'Bill printer';
  else if (k === 'kot' || k.startsWith('kot-')) name = 'Kitchen printer';
  else if (k.startsWith('area-') && k.length > 5) name = `${k.slice(5)} printer`;
  else name = `${k} printer`;
  return `${name} (${k})`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function clock(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

const timeOf = (job) => new Date(job.at || job.createdAt || 0).getTime() || 0;
const isWaiting = (job) => job.reason === 'no_agent' || job.status === 'pending';

function PrinterIcon({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9V2h12v7" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </svg>
  );
}

function ClockIcon({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </svg>
  );
}

function CheckIcon({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function PrintFailureBannerInner({ restaurantId, floating, className }) {
  const role = useAuthStore((s) => s.user?.role);
  const canAct = !LIST_ONLY_ROLES.has(role);
  const socket = useSocket();

  /** jobId → { jobId, printerKey, type, label, error, status, reason, createdAt?, at? } */
  const [jobs, setJobs] = useState({});
  /** printerKey → ms of the last print:ok seen for it */
  const [printingAgain, setPrintingAgain] = useState({});
  /** group key → 'retry' | 'dismiss' while a request is in flight */
  const [busy, setBusy] = useState({});
  /** group key → error text from the last failed request */
  const [groupError, setGroupError] = useState({});
  const [notice, setNotice] = useState(null);
  const noticeTimer = useRef(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; clearTimeout(noticeTimer.current); };
  }, []);

  const load = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/print-jobs/unresolved`)
      .then(({ data }) => {
        if (!alive.current) return;
        const next = {};
        for (const j of data?.jobs || []) if (j?.jobId) next[j.jobId] = j;
        setJobs(next);
      })
      // 404 = the flag went off server-side; 403 = this member may not list.
      // Either way there is nothing to show, and a banner must never break a page.
      .catch(() => {});
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!socket) return undefined;
    const onFailed = (p) => {
      if (!p?.jobId) return;
      setJobs((prev) => ({
        ...prev,
        [p.jobId]: {
          ...prev[p.jobId],
          jobId: p.jobId,
          printerKey: p.printerKey || 'bill',
          type: p.type,
          label: p.label,
          error: p.error,
          reason: p.reason || 'failed',
          status: p.reason === 'no_agent' ? 'pending' : 'failed',
          createdAt: prev[p.jobId]?.createdAt || p.at,
          at: p.at,
        },
      }));
      if (p.reason !== 'no_agent') {
        // Failing again: whatever "printing again" we showed is stale.
        setPrintingAgain((prev) => {
          if (!prev[p.printerKey]) return prev;
          const next = { ...prev };
          delete next[p.printerKey];
          return next;
        });
      }
    };
    const onOk = (p) => {
      if (!p?.printerKey) return;
      // A job that was only waiting for an agent has now printed — it is done.
      if (p.jobId) {
        setJobs((prev) => {
          if (!prev[p.jobId]) return prev;
          const next = { ...prev };
          delete next[p.jobId];
          return next;
        });
      }
      setPrintingAgain((prev) => ({ ...prev, [p.printerKey]: new Date(p.at || Date.now()).getTime() }));
    };
    socket.on('print:failed', onFailed);
    socket.on('print:ok', onOk);
    socket.on('connect', load);
    return () => {
      socket.off('print:failed', onFailed);
      socket.off('print:ok', onOk);
      socket.off('connect', load);
    };
  }, [socket, load]);

  const groups = useMemo(() => {
    const byKey = new Map();
    for (const j of Object.values(jobs)) {
      const waiting = isWaiting(j);
      const key = `${j.printerKey || 'bill'}|${waiting ? 'waiting' : 'failed'}`;
      if (!byKey.has(key)) byKey.set(key, { key, printerKey: j.printerKey || 'bill', waiting, jobs: [] });
      byKey.get(key).jobs.push(j);
    }
    const list = [...byKey.values()];
    for (const g of list) g.jobs.sort((a, b) => timeOf(a) - timeOf(b));
    // Failures before waiting tickets, then by printer.
    list.sort((a, b) => (a.waiting - b.waiting) || a.printerKey.localeCompare(b.printerKey));
    return list;
  }, [jobs]);

  const showNotice = (text) => {
    clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = setTimeout(() => { if (alive.current) setNotice(null); }, 8000);
  };

  const runAction = async (group, action) => {
    const ids = group.jobs.map((j) => j.jobId);
    if (!ids.length || busy[group.key]) return;
    setBusy((b) => ({ ...b, [group.key]: action }));
    setGroupError((e) => ({ ...e, [group.key]: null }));
    try {
      const { data } = await axios.post(`/restaurants/${restaurantId}/print-jobs/${action}`, { jobIds: ids });
      if (!alive.current) return;
      setJobs((prev) => {
        const next = { ...prev };
        for (const id of ids) delete next[id];
        return next;
      });
      if (action === 'retry') {
        const sent = Number(data?.retried) || 0;
        const skipped = Number(data?.skipped) || 0;
        showNotice(
          `Sent ${plural(sent, 'ticket')} to print on ${printerLabel(group.printerKey)}.`
          + (skipped ? ` ${plural(skipped, 'ticket')} had already been handled.` : '')
        );
      }
      // Reconcile with the server — another till may have acted meanwhile.
      load();
    } catch (err) {
      if (!alive.current) return;
      const msg = err?.response?.data?.error || 'Could not reach the server. Try again.';
      setGroupError((e) => ({ ...e, [group.key]: msg }));
    } finally {
      if (alive.current) setBusy((b) => ({ ...b, [group.key]: null }));
    }
  };

  if (!groups.length && !notice) return null;

  const wrap = [
    floating ? 'overflow-hidden rounded-xl border border-gray-200 shadow-lg' : '',
    className,
  ].filter(Boolean).join(' ');

  return (
    <div className={wrap || undefined} data-testid="print-failure-banner">
      {groups.map((g) => {
        const n = g.jobs.length;
        const newest = g.jobs[g.jobs.length - 1];
        const oldest = g.jobs[0];
        const raw = newest?.error || '';
        const inFlight = busy[g.key];
        const err = groupError[g.key];
        const recoveredAt = printingAgain[g.printerKey];
        const recovered = !g.waiting && recoveredAt && recoveredAt >= timeOf(newest);

        if (g.waiting) {
          return (
            <div key={g.key} role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
              <ClockIcon className="h-4 w-4 shrink-0 text-amber-600" />
              <p className="min-w-0 flex-1">
                <span className="font-semibold">{printerLabel(g.printerKey)}</span>
                {' '}
                <span>Print agent offline — {plural(n, 'ticket')} waiting to print.</span>
                {err && <span className="ml-2 font-medium text-red-700">{err}</span>}
              </p>
              {canAct && (
                <button
                  type="button"
                  onClick={() => runAction(g, 'dismiss')}
                  disabled={!!inFlight}
                  className="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                >
                  Dismiss
                </button>
              )}
            </div>
          );
        }

        return (
          <div key={g.key} role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-900">
            <PrinterIcon className="h-4 w-4 shrink-0 text-red-600" />
            <p className="min-w-0 flex-1">
              <span className="font-semibold">{printerLabel(g.printerKey)}</span>
              {' '}
              <span>is not printing — {plural(n, 'ticket')} failed since {clock(oldest?.createdAt || oldest?.at)}.</span>
              {' '}
              Last error: <span title={raw}>{humanPrintError(raw)}</span>.
              {recovered && (
                <span className="ml-2 inline-flex items-center gap-1 font-medium text-emerald-700">
                  <CheckIcon className="h-3.5 w-3.5" />
                  Printing again now — safe to reprint.
                </span>
              )}
              {err && <span className="ml-2 font-medium text-red-700">{err}</span>}
            </p>
            {canAct && (
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => runAction(g, 'retry')}
                  disabled={!!inFlight}
                  className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {inFlight === 'retry' ? 'Reprinting…' : `Reprint ${n}`}
                </button>
                <button
                  type="button"
                  onClick={() => runAction(g, 'dismiss')}
                  disabled={!!inFlight}
                  className="rounded-lg px-3 py-1.5 text-sm font-medium text-red-800 hover:bg-red-100 disabled:opacity-50"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
        );
      })}
      {notice && (
        <div role="status" className="flex items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
          <CheckIcon className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}
    </div>
  );
}

/**
 * @param {{ floating?: boolean, className?: string }} props `floating` draws it
 *   as a card (rounded, shadowed) for the chrome-free /pos screen, where it
 *   overlays the page; `className` positions it there. Nothing — not even the
 *   wrapper — is rendered while there is nothing to say.
 */
export default function PrintFailureBanner({ floating = false, className = '' }) {
  const restaurant = useRestaurant();
  if (!restaurant?.flags?.printFailureAlerts || !restaurant?._id) return null;
  return <PrintFailureBannerInner restaurantId={restaurant._id} floating={floating} className={className} />;
}
