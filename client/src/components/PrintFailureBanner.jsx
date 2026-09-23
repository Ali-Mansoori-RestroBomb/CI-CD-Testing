// PrintFailureBanner — a bar per printer that has stopped printing, with
// Reprint once it is back.
//
// Why: on 2026-09-19 Jalaram's main kitchen printer failed every KOT for ~9
// hours (159 tickets) and nobody noticed — the failures were recorded on the
// server and shown to no one.
//
// Behind `restaurant.flags.printFailureAlerts`, and only for roles the server
// lets list print jobs. Otherwise this renders nothing, opens no socket and
// makes no request (the inner component, which owns all of that, is never
// mounted).
//
// Data: GET /restaurants/:rid/print-jobs/unresolved on mount, on every socket
// (re)connect and every 3 minutes while the page is visible (even with nothing
// showing — a connected-but-hung agent raises no event, so its stuck tickets
// only surface through the list); live `print:failed` / `print:ok` / `print:resolved` from the staff
// room. Reprint and Dismiss post that printer's job ids in sequential chunks
// of RETRY_CHUNK; the server reprints each at most once however many tills tap.
//
// Kinds of bar (from the server's `reason`):
//   failed       red    the agent reported an error — Reprint
//   stale        red    pending past the automatic resend window — will NOT
//                       print on its own — Reprint
//   no_agent     amber  no agent connected; prints when one reconnects
//   unconfirmed  amber  sent to a connected agent, no answer yet
//
// Mounted in OwnerLayout's alert bar — which includes /kitchen for kitchen
// staff, deliberately: the kitchen is who misses the tickets — and floating as
// a pill on the chrome-free /pos screen.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from '../api/axiosInstance.js';
import { useAuthStore } from '../store/authStore.js';
import { useSocket } from '../hooks/useSocket.js';
import { useRestaurant } from '../context/RestaurantContext.jsx';

/** Server cap on jobIds per request (printJobs.controller.js MAX_IDS). */
export const RETRY_CHUNK = 200;
/** A reprint of more tickets than this, or of older ones, asks first. */
const CONFIRM_OVER_COUNT = 5;
const CONFIRM_OLDER_THAN_MS = 15 * 60 * 1000;
const RECENT_MS = 15 * 60 * 1000;
const REFETCH_MS = 3 * 60 * 1000;

/** Who may GET the list (requireOrdersOps). `custom` is decided by its ticks — a 403 hides the banner. */
const LIST_ROLES = new Set(['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'custom']);
/** Who may reprint/dismiss (requirePosPunch). */
const ACT_ROLES = new Set(['owner', 'manager', 'supervisor', 'cashier', 'captain', 'custom']);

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
 * Settings can find it: `bill` → "Bill printer (bill)", `kot` → "Kitchen
 * printer (kot)", `kot-bar` → "Bar printer (kot-bar)", `area-ac-1` → "ac-1
 * printer (area-ac-1)". Mirrors printerName in server printRedirect.service.js
 * (the REROUTED FROM header prints the same name).
 * @param {string} key
 */
export function printerLabel(key) {
  const k = String(key || 'bill');
  let name;
  if (k === 'bill') name = 'Bill printer';
  else if (k === 'kot') name = 'Kitchen printer';
  else if (k.startsWith('kot-') && k.length > 4) name = `${k.charAt(4).toUpperCase()}${k.slice(5)} printer`;
  else if (k.startsWith('area-') && k.length > 5) name = `${k.slice(5)} printer`;
  else name = `${k} printer`;
  return `${name} (${k})`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Kitchen tickets (kot-kitchen)" — whose tickets a reroute is moving. */
function ticketsLabel(key) {
  return printerLabel(key).replace(/ printer \(/, ' tickets (');
}

function minutesAgo(iso) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m === 0 ? 'printed just now' : `printed ${m} min ago`;
}

/** Reroutes still in force. */
const liveRedirects = (list) => (list || []).filter((r) => r?.fromKey && r?.toKey && new Date(r.expiresAt).getTime() > Date.now());

function clock(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** When the ticket was queued (the order time), falling back to the event time. */
const queuedAt = (job) => new Date(job.createdAt || job.at || 0).getTime() || 0;
/** Most recent thing we heard about the ticket. */
const lastHeard = (job) => new Date(job.at || job.createdAt || 0).getTime() || 0;

function kindOf(job) {
  if (job.reason === 'stale' || job.reason === 'no_agent' || job.reason === 'unconfirmed') return job.reason;
  if (job.status === 'pending') return 'no_agent';
  return 'failed';
}
const KIND_ORDER = { failed: 0, stale: 1, unconfirmed: 2, no_agent: 3 };
const canReprint = (kind) => kind === 'failed' || kind === 'stale';
const isRed = (kind) => kind === 'failed' || kind === 'stale';

const hiddenKey = (rid) => `rb_print_alert_hidden:${rid}`;
function readHidden(rid) {
  try {
    const raw = sessionStorage.getItem(hiddenKey(rid));
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}
function writeHidden(rid, ids) {
  try { sessionStorage.setItem(hiddenKey(rid), JSON.stringify([...ids].slice(-1000))); } catch { /* private mode */ }
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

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

function ChevronIcon({ open, className = 'h-4 w-4' }) {
  return (
    <svg className={`${className} transition-transform ${open ? 'rotate-180' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function PrintFailureBannerInner({ restaurantId, floating, className }) {
  const role = useAuthStore((s) => s.user?.role);
  const canAct = ACT_ROLES.has(role);
  const socket = useSocket();

  /** jobId → { jobId, printerKey, type, label, error, status, reason, createdAt?, at? } */
  const [jobs, setJobs] = useState({});
  /** The server refused the list (403): this member sees nothing, events included. */
  const [forbidden, setForbidden] = useState(false);
  /** printerKey → ms of the last print:ok seen for it */
  const [printingAgain, setPrintingAgain] = useState({});
  /** group key → 'retry' | 'dismiss' while a request is in flight */
  const [busy, setBusy] = useState({});
  /** group key → error text from the last failed request */
  const [groupError, setGroupError] = useState({});
  /** The open confirm step: { key, toKey? } — toKey set when it confirms a reroute. */
  const [confirming, setConfirming] = useState(null);
  /** Printer reroutes in force, from /unresolved and print:redirect_changed. */
  const [redirects, setRedirects] = useState([]);
  /** The open "Send to another printer" picker: { key, loading, targets, error }. */
  const [picking, setPicking] = useState(null);
  /** The picker's "also send new tickets there" box — on by default. */
  const [alsoRedirect, setAlsoRedirect] = useState(true);
  const [notice, setNotice] = useState(null);
  const [hidden, setHidden] = useState(() => readHidden(restaurantId));
  const [expanded, setExpanded] = useState(false);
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
        setRedirects(Array.isArray(data?.redirects) ? data.redirects : []);
      })
      .catch((err) => {
        // 403 = this member may not list: show nothing, ever. 404 = the flag
        // went off server-side. Anything else: keep what we have — a banner
        // must never break a page.
        const status = err?.response?.status;
        if (!alive.current) return;
        if (status === 403) setForbidden(true);
        if (status === 403 || status === 404) { setJobs({}); setRedirects([]); }
      });
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!socket) return undefined;
    const dropIds = (ids) => {
      const set = new Set((ids || []).map(String));
      if (!set.size) return;
      setJobs((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of set) if (next[id]) { delete next[id]; changed = true; }
        return changed ? next : prev;
      });
    };
    const onFailed = (p) => {
      if (!p?.jobId) return;
      setJobs((prev) => ({
        ...prev,
        [p.jobId]: {
          ...prev[p.jobId],
          jobId: p.jobId,
          printerKey: p.printerKey || 'bill',
          type: p.type,
          label: p.label ?? prev[p.jobId]?.label,
          error: p.error,
          reason: p.reason || 'failed',
          status: p.reason === 'no_agent' ? 'pending' : 'failed',
          // The queue time (the order), not the failure time: "last 15 min"
          // and the confirm threshold are about how old the ticket is.
          createdAt: p.createdAt || prev[p.jobId]?.createdAt || p.at,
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
      // A job that was only waiting has now printed — it is done.
      if (p.jobId) dropIds([p.jobId]);
      setPrintingAgain((prev) => ({ ...prev, [p.printerKey]: new Date(p.at || Date.now()).getTime() }));
    };
    const onResolved = (p) => dropIds(p?.jobIds);
    const onRedirects = (p) => setRedirects(Array.isArray(p?.redirects) ? p.redirects : []);
    socket.on('print:failed', onFailed);
    socket.on('print:ok', onOk);
    socket.on('print:resolved', onResolved);
    socket.on('print:redirect_changed', onRedirects);
    socket.on('connect', load);
    return () => {
      socket.off('print:failed', onFailed);
      socket.off('print:ok', onOk);
      socket.off('print:resolved', onResolved);
      socket.off('print:redirect_changed', onRedirects);
      socket.off('connect', load);
    };
  }, [socket, load]);

  // "Hide for now" remembers WHAT it hid: the ticket AND its kind. A hidden
  // "waiting" ticket that turns stale or failed is news, and shows again.
  const activeRedirectList = liveRedirects(redirects);
  const hideKeys = useMemo(() => [
    ...Object.values(jobs).map((j) => `${j.jobId}|${kindOf(j)}`),
    ...liveRedirects(redirects).map((r) => `redirect|${r.fromKey}|${r.toKey}|${r.setAt}`),
  ], [jobs, redirects]);
  const isHidden = hideKeys.length > 0 && hideKeys.every((k) => hidden.has(k));

  // Keep the list honest while the page is visible: tickets stuck on a
  // connected-but-hung agent (no event is ever raised for them), tickets that
  // aged into "stale", were TTL-deleted, or were resolved on a till whose event
  // we missed. Bounded by the flag and role gates above; no poll once a 403
  // has said this member may not list.
  useEffect(() => {
    if (forbidden) return undefined;
    const id = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') load();
    }, REFETCH_MS);
    return () => clearInterval(id);
  }, [forbidden, load]);

  const groups = useMemo(() => {
    const byKey = new Map();
    for (const j of Object.values(jobs)) {
      const kind = kindOf(j);
      const printerKey = j.printerKey || 'bill';
      const key = `${printerKey}|${kind}`;
      if (!byKey.has(key)) byKey.set(key, { key, printerKey, kind, jobs: [] });
      byKey.get(key).jobs.push(j);
    }
    const list = [...byKey.values()];
    for (const g of list) g.jobs.sort((a, b) => queuedAt(a) - queuedAt(b));
    list.sort((a, b) => (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || a.printerKey.localeCompare(b.printerKey));
    return list;
  }, [jobs]);

  const showNotice = (text) => {
    clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = setTimeout(() => { if (alive.current) setNotice(null); }, 8000);
  };

  const hideForNow = () => {
    const next = new Set([...hidden, ...hideKeys]);
    setHidden(next);
    writeHidden(restaurantId, next);
    setExpanded(false);
    setConfirming(null);
    setPicking(null);
  };

  /**
   * Post `ids` in sequential chunks; stop at the first refusal.
   * action: 'retry' | 'dismiss' | 'reroute' (with opts.toKey; opts.alsoRedirect
   * then also sends the printer's NEW tickets there until end of day).
   */
  const runAction = async (group, action, ids, opts = {}) => {
    if (!ids.length || busy[group.key]) return;
    setConfirming(null);
    setPicking(null);
    setBusy((b) => ({ ...b, [group.key]: action }));
    setGroupError((e) => ({ ...e, [group.key]: null }));
    let retried = 0;
    let skipped = 0;
    const done = [];
    let failure = null;
    for (const part of chunk(ids, RETRY_CHUNK)) {
      try {
        const body = action === 'reroute' ? { jobIds: part, toKey: opts.toKey } : { jobIds: part };
        // eslint-disable-next-line no-await-in-loop -- sequential on purpose: one batch at a time
        const { data } = await axios.post(`/restaurants/${restaurantId}/print-jobs/${action}`, body);
        retried += Number(action === 'reroute' ? data?.rerouted : data?.retried) || 0;
        skipped += Number(data?.skipped) || 0;
        done.push(...part);
      } catch (err) {
        failure = err?.response?.data?.error || 'Could not reach the server. Try again.';
        break;
      }
    }
    let redirected = false;
    if (action === 'reroute' && done.length && !failure && opts.alsoRedirect) {
      try {
        const { data } = await axios.post(`/restaurants/${restaurantId}/print-redirects`, { fromKey: group.printerKey, toKey: opts.toKey });
        if (alive.current && Array.isArray(data?.redirects)) setRedirects(data.redirects);
        redirected = true;
      } catch (err) {
        failure = `Tickets sent, but new tickets could not be rerouted: ${err?.response?.data?.error || 'could not reach the server.'}`;
      }
    }
    if (!alive.current) return;
    if (done.length) {
      setJobs((prev) => {
        const next = { ...prev };
        for (const id of done) delete next[id];
        return next;
      });
    }
    if (action === 'retry' && done.length) {
      showNotice(
        `Sent ${plural(retried, 'ticket')} to print on ${printerLabel(group.printerKey)}.`
        + (skipped ? ` ${plural(skipped, 'ticket')} had already been handled.` : '')
      );
    }
    if (action === 'reroute' && done.length) {
      showNotice(
        `Sent ${plural(retried, 'ticket')} to ${printerLabel(opts.toKey)}.`
        + (skipped ? ` ${plural(skipped, 'ticket')} had already been handled.` : '')
        + (redirected ? ` New ${ticketsLabel(group.printerKey)} will go there until end of day.` : '')
      );
    }
    if (failure) setGroupError((e) => ({ ...e, [group.key]: failure }));
    setBusy((b) => ({ ...b, [group.key]: null }));
    // Reconcile with the server — another till may have acted meanwhile.
    if (done.length) load();
  };

  const needsConfirm = (group) => group.jobs.length > CONFIRM_OVER_COUNT
    || Date.now() - queuedAt(group.jobs[0]) > CONFIRM_OLDER_THAN_MS;

  const onReprint = (group) => {
    if (needsConfirm(group)) {
      setPicking(null);
      setConfirming({ key: group.key });
      return;
    }
    runAction(group, 'retry', group.jobs.map((j) => j.jobId));
  };

  const onSendElsewhere = (group) => {
    setConfirming(null);
    setAlsoRedirect(true);
    setPicking({ key: group.key, loading: true, targets: [], error: null });
    axios
      .get(`/restaurants/${restaurantId}/print-jobs/targets`, { params: { from: group.printerKey } })
      .then(({ data }) => {
        if (!alive.current) return;
        setPicking((p) => (p?.key === group.key ? { ...p, loading: false, targets: data?.targets || [] } : p));
      })
      .catch((err) => {
        if (!alive.current) return;
        setPicking((p) => (p?.key === group.key
          ? { ...p, loading: false, error: err?.response?.data?.error || 'Could not load the printers. Try again.' }
          : p));
      });
  };

  const onChooseTarget = (group, toKey) => {
    setPicking(null);
    if (needsConfirm(group)) {
      setConfirming({ key: group.key, toKey });
      return;
    }
    runAction(group, 'reroute', group.jobs.map((j) => j.jobId), { toKey, alsoRedirect });
  };

  const onStopRedirect = async (r) => {
    const key = `redirect|${r.fromKey}`;
    if (busy[key]) return;
    setBusy((b) => ({ ...b, [key]: 'stop' }));
    setGroupError((e) => ({ ...e, [key]: null }));
    try {
      const { data } = await axios.delete(`/restaurants/${restaurantId}/print-redirects/${encodeURIComponent(r.fromKey)}`);
      if (!alive.current) return;
      setRedirects(Array.isArray(data?.redirects) ? data.redirects : []);
      showNotice(data?.testTicket
        ? `Rerouting stopped. A test ticket was sent to the ${printerLabel(r.fromKey)}.`
        : 'Rerouting stopped.');
    } catch (err) {
      if (!alive.current) return;
      setGroupError((e) => ({ ...e, [key]: err?.response?.data?.error || 'Could not reach the server. Try again.' }));
    } finally {
      if (alive.current) setBusy((b) => ({ ...b, [key]: null }));
    }
  };

  const hasAnything = groups.length > 0 || activeRedirectList.length > 0;
  if (forbidden || ((!hasAnything || isHidden) && !notice)) return null;

  const visibleGroups = isHidden ? [] : groups;
  const visibleRedirects = isHidden ? [] : activeRedirectList;

  function alsoRedirectBox(g) {
    return (
      <label className="mt-2 flex items-center gap-2 text-xs text-gray-700">
        <input
          type="checkbox"
          checked={alsoRedirect}
          onChange={(e) => setAlsoRedirect(e.target.checked)}
          className="h-4 w-4"
        />
        Also send new tickets for this printer there until it&apos;s fixed
        <span className="sr-only">{` (${printerLabel(g.printerKey)})`}</span>
      </label>
    );
  }

  function renderPicker(g) {
    const p = picking;
    return (
      <div role="dialog" aria-label={`Send to another printer: ${printerLabel(g.printerKey)}`} className="mt-2 w-full rounded-lg border border-red-200 bg-white p-3 text-gray-900">
        <p className="text-sm font-medium">Send these tickets to a printer that is working:</p>
        {g.printerKey === 'bill' && (
          <p className="mt-1 text-xs font-medium text-amber-800">
            Bills and receipts will print there too, while the bill printer is rerouted.
          </p>
        )}
        {/* Service-area printers print that area's bills and token slips too. */}
        {g.printerKey.startsWith('area-') && (
          <p className="mt-1 text-xs font-medium text-amber-800">
            Bills and receipts for this area will print there too.
          </p>
        )}
        {p.loading && <p className="mt-2 text-xs text-gray-500">Checking which printers are working…</p>}
        {p.error && <p className="mt-2 text-xs font-medium text-red-700">{p.error}</p>}
        {!p.loading && !p.error && !p.targets.length && (
          <p className="mt-2 text-sm text-gray-700">No other printer is working right now</p>
        )}
        {!p.loading && p.targets.length > 0 && (
          <div className="mt-2 flex flex-col gap-1.5">
            {p.targets.map((t) => (
              <button
                key={t.printerKey}
                type="button"
                onClick={() => onChooseTarget(g, t.printerKey)}
                className="rounded-lg border border-gray-200 px-3 py-2 text-left text-sm hover:bg-gray-50"
              >
                {`${printerLabel(t.printerKey)} — ${t.untested || !t.lastPrintedAt
                  ? 'no ticket in the last 30 min (untested)'
                  : minutesAgo(t.lastPrintedAt)}`}
              </button>
            ))}
          </div>
        )}
        {!p.loading && p.targets.length > 0 && alsoRedirectBox(g)}
        <div className="mt-3">
          <button type="button" onClick={() => setPicking(null)} className="rounded-lg px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100">
            Cancel
          </button>
        </div>
      </div>
    );
  }

  function renderConfirm(g, toKey) {
    const n = g.jobs.length;
    const first = g.jobs[0];
    const last = g.jobs[n - 1];
    const cutoff = Date.now() - RECENT_MS;
    const recent = g.jobs.filter((j) => queuedAt(j) >= cutoff);
    return (
      <div role="dialog" aria-label={`Reprint tickets for ${printerLabel(g.printerKey)}`} className="mt-2 w-full rounded-lg border border-red-200 bg-white p-3 text-gray-900">
        <p className="text-sm font-medium">
          {plural(n, 'ticket')} from {clock(first.createdAt || first.at)} to {clock(last.createdAt || last.at)}
        </p>
        <p className="mt-1 text-xs text-gray-600">
          Check with the kitchen first — a ticket can print even when the printer reported an error, and old orders may already be served.
        </p>
        <ul className="mt-2 max-h-40 overflow-y-auto rounded border border-gray-100 text-xs">
          {g.jobs.map((j) => (
            <li key={j.jobId} className="flex gap-2 border-b border-gray-50 px-2 py-1 last:border-b-0">
              <span className="shrink-0 tabular-nums text-gray-500">{clock(j.createdAt || j.at)}</span>
              <span className="truncate">{j.label || j.jobId}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => (toKey
              ? runAction(g, 'reroute', g.jobs.map((j) => j.jobId), { toKey, alsoRedirect })
              : runAction(g, 'retry', g.jobs.map((j) => j.jobId)))}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700"
          >
            {toKey ? `Send all ${n} to ${printerLabel(toKey)}` : `Reprint all ${n}`}
          </button>
          <button
            type="button"
            disabled={!recent.length}
            onClick={() => (toKey
              ? runAction(g, 'reroute', recent.map((j) => j.jobId), { toKey, alsoRedirect })
              : runAction(g, 'retry', recent.map((j) => j.jobId)))}
            className="rounded-lg border border-red-300 px-3 py-1.5 text-sm font-medium text-red-800 hover:bg-red-50 disabled:opacity-50"
          >
            {toKey ? `Send last 15 min (${recent.length})` : `Reprint last 15 min (${recent.length})`}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(null)}
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100"
          >
            Cancel
          </button>
        </div>
        {toKey && alsoRedirectBox(g)}
      </div>
    );
  }

  function renderBar(g) {
    const n = g.jobs.length;
    const newest = g.jobs.reduce((a, b) => (lastHeard(b) > lastHeard(a) ? b : a), g.jobs[0]);
    const oldest = g.jobs[0];
    const raw = newest?.error || '';
    const inFlight = busy[g.key];
    const err = groupError[g.key];
    const red = isRed(g.kind);
    const recoveredAt = printingAgain[g.printerKey];
    const recovered = red && recoveredAt && recoveredAt >= lastHeard(newest);

    let message;
    if (g.kind === 'failed') {
      message = (
        <>
          <span>is not printing — {plural(n, 'ticket')} failed since {clock(oldest?.createdAt || oldest?.at)}.</span>
          {' '}
          Last error: <span title={raw}>{humanPrintError(raw)}</span>.
        </>
      );
    } else if (g.kind === 'stale') {
      message = (
        <span>
          — {plural(n, 'ticket')} from {clock(oldest?.createdAt || oldest?.at)} will NOT print automatically — reprint once the agent is back.
        </span>
      );
    } else if (g.kind === 'unconfirmed') {
      message = (
        <span>
          — {plural(n, 'ticket')} sent to the print agent but not confirmed yet — they may still print. Check the printer.
        </span>
      );
    } else {
      message = <span>Print agent offline — {plural(n, 'ticket')} waiting to print.</span>;
    }

    const tone = red
      ? 'border-red-200 bg-red-50 text-red-900'
      : 'border-amber-200 bg-amber-50 text-amber-900';

    return (
      <div key={g.key} role={red ? 'alert' : 'status'} className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2 text-sm ${tone}`}>
        {red
          ? <PrinterIcon className="h-4 w-4 shrink-0 text-red-600" />
          : <ClockIcon className="h-4 w-4 shrink-0 text-amber-600" />}
        <p className="min-w-0 flex-1">
          <span className="font-semibold">{printerLabel(g.printerKey)}</span>
          {' '}
          {message}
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
            {canReprint(g.kind) && (
              <button
                type="button"
                onClick={() => onReprint(g)}
                disabled={!!inFlight}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {inFlight === 'retry' ? 'Reprinting…' : `Reprint ${n}`}
              </button>
            )}
            {canReprint(g.kind) && (
              <button
                type="button"
                onClick={() => onSendElsewhere(g)}
                disabled={!!inFlight}
                className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-800 hover:bg-red-50 disabled:opacity-50"
              >
                {inFlight === 'reroute' ? 'Sending…' : 'Send to another printer'}
              </button>
            )}
            <button
              type="button"
              onClick={() => runAction(g, 'dismiss', g.jobs.map((j) => j.jobId))}
              disabled={!!inFlight}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${red ? 'text-red-800 hover:bg-red-100' : 'text-amber-800 hover:bg-amber-100'}`}
            >
              Dismiss
            </button>
          </div>
        )}
        {picking?.key === g.key && renderPicker(g)}
        {confirming?.key === g.key && renderConfirm(g, confirming.toKey)}
      </div>
    );
  }

  function renderRedirect(r) {
    const key = `redirect|${r.fromKey}`;
    const err = groupError[key];
    return (
      <div key={key} role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
        <PrinterIcon className="h-4 w-4 shrink-0 text-amber-600" />
        <p className="min-w-0 flex-1">
          <span>
            {`${ticketsLabel(r.fromKey)} are going to the ${printerLabel(r.toKey)} — since ${clock(r.setAt)}, until end of day.`}
          </span>
          {err && <span className="ml-2 font-medium text-red-700">{err}</span>}
        </p>
        {canAct && (
          <button
            type="button"
            onClick={() => onStopRedirect(r)}
            disabled={!!busy[key]}
            className="shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
          >
            Stop rerouting
          </button>
        )}
      </div>
    );
  }

  /** Failures first, then where tickets are being rerouted, then the waiting ones. */
  function renderAll() {
    return (
      <>
        {visibleGroups.filter((g) => isRed(g.kind)).map(renderBar)}
        {visibleRedirects.map(renderRedirect)}
        {visibleGroups.filter((g) => !isRed(g.kind)).map(renderBar)}
      </>
    );
  }

  const noticeRow = notice && (
    <div role="status" className="flex items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
      <CheckIcon className="h-4 w-4 shrink-0 text-emerald-600" />
      <span>{notice}</span>
    </div>
  );

  const anyVisible = visibleGroups.length > 0 || visibleRedirects.length > 0;
  const hideRow = anyVisible && (
    <div className="flex justify-end border-b border-gray-200 bg-white px-4 py-1">
      <button type="button" onClick={hideForNow} className="rounded px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100">
        Hide for now
      </button>
    </div>
  );

  if (floating) {
    const total = visibleGroups.reduce((s, g) => s + g.jobs.length, 0);
    const anyRed = visibleGroups.some((g) => isRed(g.kind));
    let pillLabel;
    if (anyRed) pillLabel = `Printer problem — ${plural(total, 'ticket')}`;
    else if (total) pillLabel = `${plural(total, 'ticket')} waiting to print`;
    else pillLabel = `Rerouting ${plural(visibleRedirects.length, 'printer')}`;
    return (
      // The wrapper is as wide as the expanded card; only what is drawn takes
      // taps, so the empty sides of a collapsed pill never block the spots below.
      <div className={`pointer-events-none ${className}`.trim()} data-testid="print-failure-banner">
        {anyVisible && (
          <div className="flex justify-center">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className={`pointer-events-auto inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold shadow-md ${
                anyRed ? 'border-red-300 bg-red-600 text-white' : 'border-amber-300 bg-amber-100 text-amber-900'
              }`}
            >
              {anyRed ? <PrinterIcon className="h-4 w-4" /> : <ClockIcon className="h-4 w-4" />}
              {pillLabel}
              <ChevronIcon open={expanded} className="h-4 w-4" />
            </button>
          </div>
        )}
        {expanded && anyVisible && (
          <div className="pointer-events-auto mt-2 max-h-[60vh] overflow-y-auto overflow-x-hidden rounded-xl border border-gray-200 bg-white shadow-lg">
            {renderAll()}
            {hideRow}
          </div>
        )}
        {noticeRow && <div className="pointer-events-auto mt-2 overflow-hidden rounded-xl shadow-md">{noticeRow}</div>}
      </div>
    );
  }

  return (
    <div className={className || undefined} data-testid="print-failure-banner">
      {renderAll()}
      {hideRow}
      {noticeRow}
    </div>
  );
}

/**
 * @param {{ floating?: boolean, className?: string }} props `floating` renders a
 *   compact pill that expands on tap, for the chrome-free /pos screen, where it
 *   overlays the page; `className` positions it there. Nothing — not even the
 *   wrapper — is rendered while there is nothing to say.
 */
export default function PrintFailureBanner({ floating = false, className = '' }) {
  const restaurant = useRestaurant();
  const role = useAuthStore((s) => s.user?.role);
  if (!restaurant?.flags?.printFailureAlerts || !restaurant?._id) return null;
  if (!LIST_ROLES.has(role)) return null;
  return <PrintFailureBannerInner restaurantId={restaurant._id} floating={floating} className={className} />;
}
