import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useSocket } from '../../hooks/useSocket.js';
import { useAuthStore } from '../../store/authStore.js';
import { useUiStore } from '../../store/uiStore.js';
import * as api from '../../api/supportChat.js';
import ChatThread from './ChatThread.jsx';
import { mergeMessage } from './mergeMessage.js';

// Owner and manager only. Deliberately NOT plan-gated: a suspended or expired store may still ask for help.
const ALLOWED_ROLES = new Set(['owner', 'manager']);
// Full-screen operational surfaces where a floating button would cover controls.
const HIDDEN_PREFIXES = ['/kitchen', '/qsr-pos', '/captain', '/kds'];
const MAX_BODY = 2000;
const MAX_ATTACH = 3;
const MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_RE = /^image\/(png|jpe?g|webp|gif)$/;

const onHiddenPath = (pathname) => HIDDEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

export { mergeMessage };

/**
 * A manager narrowed by module ticks reaches /support/* only with the whole Settings
 * area or its "Support tickets" segment (server: config/modules.js, enforced by
 * enforceModulePermissions). `settings:view` alone opens reads but refuses the send,
 * so it does not count. No ticks = the role's usual access.
 */
export function canUseSupportChat(user) {
  const perms = user?.permissions;
  if (user?.role !== 'manager' || !Array.isArray(perms) || perms.length === 0) return true;
  return perms.includes('settings') || perms.includes('settings:support');
}

const isLocal = (m) => m.pending || m.failed;

function uploadError(err) {
  const s = err?.response?.status;
  if (s === 503) return 'Attachments are unavailable right now. You can still send text.';
  if (s === 413) return 'That image is over 5 MB. Choose a smaller one.';
  if (s === 400) return 'Attach a PNG, JPG, WEBP or GIF image.';
  return 'Upload failed. Try again.';
}

export default function SupportChatWidget() {
  const user = useAuthStore((s) => s.user);
  const { pathname } = useLocation();
  const socket = useSocket();
  const rid = user?.restaurantId;
  const visible = !!rid && ALLOWED_ROLES.has(user?.role) && !onHiddenPath(pathname);
  const [forbidden, setForbidden] = useState(false); // the server said MODULE_FORBIDDEN despite the ticks we hold
  const blocked = !canUseSupportChat(user) || forbidden;
  const live = visible && !blocked; // only a live widget loads, listens or sends

  const [open, setOpen] = useState(false);
  const bottomNavHidden = useUiStore((s) => s.bottomNavHidden);
  const [ticket, setTicket] = useState(null);
  const [messages, setMessages] = useState([]);
  const [hours, setHours] = useState(null);
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(0);
  const [unread, setUnread] = useState(0);
  const [notice, setNotice] = useState('');
  const [rated, setRated] = useState(false);
  const ticketRef = useRef(null);
  const epochRef = useRef(0); // bumped on every outlet change; late responses from an earlier epoch are dropped
  const payloads = useRef(new Map()); // clientMsgId -> payload, so Retry resends the SAME id

  const setTicketBoth = useCallback((t) => { ticketRef.current = t; setTicket(t); }, []);

  /**
   * Apply a ticket from the server. A different _id means a new conversation: the old
   * thread goes (local pending/failed bubbles stay, they belong to the next send); a
   * closed ticket leaves the widget ready to start fresh, so the next send carries
   * context again.
   */
  const applyTicket = useCallback((t) => {
    if (!t) return;
    const cur = ticketRef.current;
    if (t.status === 'closed') {
      if (cur && cur._id !== t._id) return; // some other conversation closed
      setTicketBoth(null); setMessages((l) => l.filter(isLocal)); setRated(false); setUnread(0);
      return;
    }
    if (cur && cur._id !== t._id) { setMessages((l) => l.filter(isLocal)); setRated(false); setUnread(0); }
    setTicketBoth(cur && cur._id === t._id ? { ...cur, ...t } : t);
  }, [setTicketBoth]);

  const load = useCallback(async () => {
    const epoch = epochRef.current;
    const d = await api.getOwnerChat(rid);
    if (epoch !== epochRef.current) return; // outlet changed while this was in flight
    const prevId = ticketRef.current?._id;
    setTicketBoth(d.ticket || null);
    const server = d.messages || [];
    const known = new Set(server.map((m) => m.clientMsgId).filter(Boolean));
    // Keep optimistic bubbles the server has not echoed yet; their payloads are still queued for Retry.
    setMessages((l) => [...server, ...l.filter((m) => isLocal(m) && !known.has(m.clientMsgId))]);
    setHours(d.supportHours || null);
    setUnread(d.ticket?.ownerUnread || 0);
    if (!d.ticket || d.ticket._id !== prevId) setRated(false);
  }, [rid, setTicketBoth]);

  // Outlet switch (or first mount): drop everything that belonged to the previous outlet.
  // Keyed on rid ALONE: `visible` flips on navigation to/from a hidden path while the
  // component stays mounted, and that must not wipe the draft, the pop-up or in-flight sends.
  useEffect(() => {
    epochRef.current += 1;
    payloads.current.clear();
    setTicketBoth(null); setMessages([]); setHours(null); setDraft(''); setAttachments([]);
    setUploading(0); setUnread(0); setNotice(''); setRated(false); setOpen(false); setForbidden(false);
  }, [rid, setTicketBoth]);

  // Load/refresh when the widget becomes available. Merges (see load), never clears.
  useEffect(() => {
    if (!live) return;
    load().catch((err) => { if (err?.response?.data?.code === 'MODULE_FORBIDDEN') setForbidden(true); });
  }, [live, load]);

  const ticketId = ticket?._id;
  useEffect(() => {
    if (open && ticketId) { api.markOwnerRead(rid)?.catch?.(() => {}); setUnread(0); }
  }, [open, ticketId, rid, messages.length]);

  useEffect(() => {
    if (!socket || !live) return undefined;
    // The outlet room also carries legacy form tickets; only chat tickets belong in this widget.
    const onMessage = ({ ticketId: tid, channel, message }) => {
      if (!message || channel !== 'chat') return;
      const cur = ticketRef.current;
      if (cur && tid && String(tid) !== cur._id) return; // another conversation
      setMessages((l) => mergeMessage(l, message));
      if (message.sender === 'admin' && !open) setUnread((n) => n + 1);
      if (!cur && tid) { // first message came from another device: adopt its ticket, then fetch the rest
        setTicketBoth({ _id: String(tid), status: 'open' });
        load().catch(() => {});
      }
    };
    const onTicket = ({ ticket: t }) => { if (t?.channel === 'chat') applyTicket(t); };
    const onReconnect = () => load().catch(() => {});
    socket.on('support:message', onMessage);
    socket.on('support:ticket_updated', onTicket);
    socket.on('connect', onReconnect);
    return () => {
      socket.off('support:message', onMessage);
      socket.off('support:ticket_updated', onTicket);
      socket.off('connect', onReconnect);
    };
  }, [socket, live, open, load, applyTicket, setTicketBoth]);

  const post = useCallback(async (clientMsgId) => {
    const epoch = epochRef.current;
    const payload = payloads.current.get(clientMsgId);
    if (!payload) return;
    const mark = (patch) => setMessages((l) => l.map((m) => (m.clientMsgId === clientMsgId && isLocal(m) ? { ...m, ...patch } : m)));
    mark({ pending: true, failed: false });
    try {
      const r = await api.sendOwnerMessage(rid, payload);
      if (epoch !== epochRef.current) return; // sent under another outlet; never show it here
      payloads.current.delete(clientMsgId);
      if (r.ticket) applyTicket(r.ticket);
      setMessages((l) => mergeMessage(l, r.message));
    } catch {
      if (epoch === epochRef.current) mark({ pending: false, failed: true });
    }
  }, [rid, applyTicket]);

  if (!visible) return null;

  const send = (e) => {
    e?.preventDefault();
    const text = draft.trim();
    if (uploading || (!text && !attachments.length)) return;
    const clientMsgId = api.newClientMsgId();
    const urls = attachments.map((a) => a.url);
    const payload = { body: text || 'Screenshot', clientMsgId };
    if (urls.length) payload.attachments = urls;
    if (!ticketRef.current) payload.context = { route: pathname, appVersion: import.meta.env.VITE_APP_VERSION || 'dev', userAgent: navigator.userAgent };
    payloads.current.set(clientMsgId, payload);
    setMessages((l) => [...l, {
      _id: `local-${clientMsgId}`, clientMsgId, sender: 'owner', body: payload.body,
      attachments: urls.map((url) => ({ url, kind: 'image' })), createdAt: new Date().toISOString(), pending: true,
    }]);
    setDraft(''); setAttachments([]); setNotice('');
    post(clientMsgId);
  };

  const attach = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setNotice('');
    const slots = MAX_ATTACH - attachments.length - uploading;
    const take = files.slice(0, Math.max(0, slots));
    if (files.length > take.length) setNotice(`You can attach up to ${MAX_ATTACH} images per message.`);
    const ok = [];
    for (const f of take) {
      if (!IMAGE_RE.test(f.type)) { setNotice('Attach a PNG, JPG, WEBP or GIF image.'); continue; }
      if (f.size > MAX_BYTES) { setNotice('That image is over 5 MB. Choose a smaller one.'); continue; }
      ok.push(f);
    }
    if (!ok.length) return;
    const epoch = epochRef.current;
    setUploading((n) => n + ok.length);
    await Promise.all(ok.map(async (f) => {
      try {
        const { url } = await api.uploadOwnerAttachment(rid, f);
        if (epoch === epochRef.current) setAttachments((a) => (a.length < MAX_ATTACH ? [...a, { url, name: f.name }] : a));
      } catch (err) {
        if (epoch === epochRef.current) setNotice(uploadError(err));
      } finally {
        if (epoch === epochRef.current) setUploading((n) => n - 1);
      }
    }));
  };

  const rate = async (n) => {
    setRated(true);
    try { await api.submitOwnerSatisfaction(rid, ticket._id, n); } catch { setRated(false); setNotice('Could not save your rating. Try again.'); }
  };

  // Phones: lift the button above MobileBottomNav (fixed, md:hidden, ~60px +
  // safe-area inset) — at bottom-5 it sat on the More tab (owner report
  // 2026-10-11). A full-screen flow that hides the bar gets the corner back.
  const helpBottom = bottomNavHidden ? 'bottom-5' : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-5';
  const status = ticket?.status;
  const banner = status === 'open' ? "We've got your message. Someone from the team will join in a few minutes."
    : status === 'claimed' && ticket.claimedByName ? `${ticket.claimedByName} from RestroBomb joined` : null;
  const canSend = !uploading && (draft.trim() || attachments.length);

  return (
    <>
      <button type="button" aria-label="Help" onClick={() => setOpen((v) => !v)}
        className={`fixed ${helpBottom} right-5 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg`}>
        ?{unread > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 text-xs">{unread}</span>}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex flex-col bg-white sm:inset-auto sm:bottom-20 sm:right-5 sm:h-[520px] sm:w-[360px] sm:rounded-xl sm:border sm:shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <p className="font-medium">RestroBomb help</p>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
          </div>
          {blocked ? (
            <div className="flex-1 px-4 py-6 text-sm text-gray-600" role="status">
              <p className="font-medium text-gray-800">Support chat isn't turned on for your account.</p>
              <p className="mt-2">Ask the owner to give you access to Settings → Support tickets, or ask them to message us.</p>
            </div>
          ) : (<>
          {hours && !hours.open && <p className="bg-amber-50 px-4 py-2 text-xs text-amber-800">We're online {hours.label} IST. Leave a message and we'll reply when we're back.</p>}
          {banner && <p className="bg-indigo-50 px-4 py-2 text-xs text-indigo-800">{banner}</p>}
          {!ticket && !messages.length && <p className="px-4 pt-3 text-sm text-gray-600">Tell us what's going wrong — a person from our team will reply here.</p>}
          <ChatThread messages={messages} viewer="owner" onRetry={(m) => post(m.clientMsgId)} />
          {status === 'resolved' && (
            <div className="px-4 py-2 text-xs text-gray-600">
              <p>Still need help? Reply below and we'll pick it up again.</p>
              {rated ? <p className="mt-1">Thanks for the feedback.</p> : (
                <div className="mt-1 flex gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" aria-label={`Rate ${n} stars`} onClick={() => rate(n)} className="text-lg text-amber-500">★</button>
                  ))}
                </div>
              )}
            </div>
          )}
          {notice && <p className="px-4 text-xs text-red-600" role="alert">{notice}</p>}
          {(attachments.length > 0 || uploading > 0) && (
            <div className="flex gap-2 px-3 pt-2">
              {attachments.map((a) => (
                <div key={a.url} className="relative">
                  <img src={a.url} alt="pending attachment" className="h-12 w-12 rounded object-cover" />
                  <button type="button" aria-label="Remove attachment" className="absolute -right-1 -top-1 rounded-full bg-gray-700 px-1 text-[10px] text-white"
                    onClick={() => setAttachments((l) => l.filter((x) => x.url !== a.url))}>✕</button>
                </div>
              ))}
              {uploading > 0 && <span className="self-center text-xs text-gray-500">Uploading…</span>}
            </div>
          )}
          <form onSubmit={send} className="flex items-end gap-2 border-t p-3">
            <label className="cursor-pointer text-gray-500" title="Attach screenshot">📎
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple className="hidden"
                onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
            </label>
            <textarea value={draft} onChange={(e) => setDraft(e.target.value.slice(0, MAX_BODY))} rows={2} maxLength={MAX_BODY}
              placeholder="Type your question…" className="flex-1 resize-none rounded border px-2 py-1 text-sm"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e); }} />
            <button type="submit" disabled={!canSend} className="rounded bg-indigo-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Send</button>
          </form>
          </>)}
        </div>
      )}
    </>
  );
}
