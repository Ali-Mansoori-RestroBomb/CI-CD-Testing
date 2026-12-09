import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import * as api from '../../../api/supportChat.js';
import ChatThread from '../../../components/support/ChatThread.jsx';
import { mergeMessage } from '../../../components/support/mergeMessage.js';
import useTrailingThrottle from '../../../hooks/useTrailingThrottle.js';
import ContactReveal from './ContactReveal.jsx';
import { canAccess } from '../../../config/superadminNav.js';

const MAX_BODY = 2000;
const MAX_ATTACH = 3;
const MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_RE = /^image\/(png|jpe?g|webp|gif)$/;
const CATEGORIES = ['billing', 'technical', 'feature_request', 'plan_change', 'bug_report', 'other', 'uncategorised'];
const isLocal = (m) => m.pending || m.failed;
const label = (s) => String(s || '').replace(/_/g, ' ');

/** Server list wins; anything the server has not echoed yet (optimistic bubbles, early socket arrivals) is kept. */
function mergeLoaded(local, server) {
  const ids = new Set(server.map((m) => m._id));
  const known = new Set(server.map((m) => m.clientMsgId).filter(Boolean));
  return [...server, ...local.filter((m) => !ids.has(m._id) && !(m.clientMsgId && known.has(m.clientMsgId)))];
}

const GONE_TEXT = {
  lost: 'This chat is no longer yours.',
  released: 'This chat was released.',
  closed: 'This chat was closed.',
};

function Notice({ children }) {
  return <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{children}</div>;
}

/**
 * One open conversation. Presentational about layout, but owns the thread's state:
 * messages, optimistic sends, the watch subscription and the claim-lost handling.
 * `onClosed(reason, name)` asks the page to drop the selection; `onChanged` asks it to refetch lists.
 */
export default function ThreadPanel({ ticketId, socket, me, summary, onClosed, onChanged }) {
  const [ticket, setTicket] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [gone, setGone] = useState(null); // { reason, name }
  const [locked, setLocked] = useState(false); // a 403 on write: stop offering the composer
  const [tab, setTab] = useState('chat');
  const [draft, setDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(0);
  const [notice, setNotice] = useState('');
  const payloads = useRef(new Map()); // clientMsgId -> payload, so Retry resends the SAME id
  const alive = useRef(true);
  const done = useRef(false); // we released it ourselves: later socket echoes are not "lost"
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;
  const changedRef = useRef(onChanged);
  changedRef.current = onChanged;

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const close = useCallback((reason, name) => {
    if (done.current) return;
    setGone({ reason, name: name ?? null });
    closedRef.current?.(reason, name ?? null);
  }, []);

  const markRead = useTrailingThrottle(() => { api.markAdminRead(ticketId)?.catch?.(() => {}); }, 1500);

  // True once this panel has proved the ticket is ours (a thread load or a watch succeeded as claimant/root).
  const everOurs = useRef(false);
  // A watch the server refused before we knew either way; settled by whichever of the load/ack lands second.
  const refused = useRef(false);

  // Fetch the thread and fold it into what is on screen. Used for the first load and again after a reconnect
  // (messages broadcast while the socket was down never arrive otherwise). The server is the authority: a
  // non-claimant gets 403 and sees only the summary.
  const fetchThread = useCallback(async (reconnect) => {
    try {
      const d = await api.getThread(ticketId);
      if (!alive.current) return;
      everOurs.current = true;
      setTicket((t) => (reconnect && t ? { ...t, ...d.ticket } : d.ticket));
      setMessages((l) => mergeLoaded(l, d.messages || []));
      setLoading(false);
      markRead();
      // The first watch was refused while we also loaded as claimant: the claim moved in between.
      if (refused.current) close('lost');
    } catch (err) {
      if (!alive.current) return;
      setLoading(false);
      if (err?.response?.status === 403) {
        if (everOurs.current) close('lost'); else setForbidden(true);
      } else if (!reconnect) setNotice(err?.response?.data?.error || 'Could not load this chat.');
    }
  }, [ticketId, close, markRead]);

  useEffect(() => { fetchThread(false); }, [fetchThread]);

  // Watch the ticket's room. Not at all once the load said 403: that ticket was never ours.
  useEffect(() => {
    if (!socket || forbidden) return undefined;
    let cancelled = false;
    const watch = async () => {
      try {
        const ack = await socket.timeout(5000).emitWithAck('support:watch', { ticketId });
        if (cancelled || !ack) return;
        if (ack.ok === true) { everOurs.current = true; refused.current = false; return; }
        // Refused. Only "lost" if it was ours; otherwise the load decides (403 -> summary, 200 -> lost).
        if (everOurs.current) close('lost'); else refused.current = true;
      } catch { /* ack timed out: not confirmed, REST still enforces the claim; the next connect retries */ }
    };
    watch();
    // Rooms do not survive a reconnect, and anything said meanwhile was missed.
    const onConnect = () => { watch(); fetchThread(true); };
    socket.on('connect', onConnect);
    return () => { cancelled = true; socket.off('connect', onConnect); socket.emit('support:unwatch', { ticketId }); };
  }, [socket, ticketId, forbidden, close, fetchThread]);

  useEffect(() => {
    if (!socket) return undefined;
    const onMessage = ({ ticketId: tid, message }) => {
      if (!message || String(tid) !== ticketId) return;
      setMessages((l) => mergeMessage(l, message));
      if (message.sender === 'owner') markRead();
    };
    const onUpdated = (u) => {
      if (!u || String(u.ticketId) !== ticketId) return;
      setTicket((t) => (t ? { ...t, status: u.status, claimedBy: u.claimedBy, claimedByName: u.claimedByName } : t));
      if (u.status === 'closed') { close('closed'); return; }
      if (me?.role === 'root') return; // root may read and post without holding the claim
      if (u.claimedBy && u.claimedBy !== me?.id) close('moved', u.claimedByName);
      else if (!u.claimedBy) close('released', null);
    };
    socket.on('support:message', onMessage);
    socket.on('support:ticket_updated', onUpdated);
    return () => { socket.off('support:message', onMessage); socket.off('support:ticket_updated', onUpdated); };
  }, [socket, ticketId, me, close, markRead]);

  const post = useCallback(async (clientMsgId) => {
    const payload = payloads.current.get(clientMsgId);
    if (!payload) return;
    const mark = (patch) => setMessages((l) => l.map((m) => (m.clientMsgId === clientMsgId && isLocal(m) ? { ...m, ...patch } : m)));
    mark({ pending: true, failed: false });
    try {
      const r = await api.sendAdminMessage(ticketId, payload);
      if (!alive.current) return;
      payloads.current.delete(clientMsgId);
      setMessages((l) => mergeMessage(l, r.message));
    } catch (err) {
      if (!alive.current) return;
      if (err?.response?.status === 403) {
        payloads.current.delete(clientMsgId);
        setMessages((l) => l.filter((m) => m.clientMsgId !== clientMsgId));
        setLocked(true);
        setNotice(err.response.data?.error || 'You can no longer post in this chat.');
      } else mark({ pending: false, failed: true });
    }
  }, [ticketId]);

  const send = (e) => {
    e?.preventDefault();
    const text = draft.trim();
    if (uploading || (!text && !attachments.length)) return;
    const clientMsgId = api.newClientMsgId();
    const urls = attachments.map((a) => a.url);
    const payload = { body: text || 'Screenshot', clientMsgId };
    if (urls.length) payload.attachments = urls;
    payloads.current.set(clientMsgId, payload);
    setMessages((l) => [...l, {
      _id: `local-${clientMsgId}`, clientMsgId, sender: 'admin', body: payload.body,
      attachments: urls.map((url) => ({ url, kind: 'image' })), createdAt: new Date().toISOString(), pending: true,
    }]);
    setDraft(''); setAttachments([]); setNotice('');
    post(clientMsgId);
  };

  const attach = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setNotice('');
    const take = files.slice(0, Math.max(0, MAX_ATTACH - attachments.length - uploading));
    if (files.length > take.length) setNotice(`You can attach up to ${MAX_ATTACH} images per message.`);
    const ok = take.filter((f) => {
      if (!IMAGE_RE.test(f.type)) { setNotice('Attach a PNG, JPG, WEBP or GIF image.'); return false; }
      if (f.size > MAX_BYTES) { setNotice('That image is over 5 MB.'); return false; }
      return true;
    });
    if (!ok.length) return;
    setUploading((n) => n + ok.length);
    await Promise.all(ok.map(async (f) => {
      try {
        const { url } = await api.uploadAdminAttachment(ticketId, f);
        if (alive.current) setAttachments((a) => (a.length < MAX_ATTACH ? [...a, { url, name: f.name }] : a));
      } catch (err) {
        if (alive.current) setNotice(err?.response?.data?.error || 'Upload failed. Try again.');
      } finally { if (alive.current) setUploading((n) => n - 1); }
    }));
  };

  const loadOlder = async () => {
    const first = messages.find((m) => !isLocal(m));
    if (!first) return;
    try {
      const d = await api.getThread(ticketId, first._id);
      if (alive.current) {
        setMessages((l) => {
          const have = new Set(l.map((m) => m._id));
          return [...(d.messages || []).filter((m) => !have.has(m._id)), ...l];
        });
      }
    } catch { /* leave as is */ }
  };

  const patch = async (change) => {
    try {
      const r = await api.patchTicket(ticketId, change);
      if (alive.current) setTicket((t) => ({ ...t, category: r.ticket?.category ?? t.category, priority: r.ticket?.priority ?? t.priority }));
      changedRef.current?.();
    } catch (err) { setNotice(err?.response?.data?.error || 'Could not update the ticket.'); }
  };

  const resolve = async () => {
    try {
      const r = await api.resolveTicket(ticketId);
      if (alive.current) setTicket((t) => ({ ...t, status: r.ticket?.status || 'resolved' }));
      changedRef.current?.();
    } catch (err) { setNotice(err?.response?.data?.error || 'Could not resolve.'); }
  };

  const release = async () => {
    try {
      await api.releaseTicket(ticketId);
      done.current = true;
      changedRef.current?.();
      closedRef.current?.('released');
    } catch (err) { setNotice(err?.response?.data?.error || 'Could not release.'); }
  };

  const addNote = async (e) => {
    e?.preventDefault();
    const body = noteDraft.trim();
    if (!body) return;
    try {
      const note = await api.addNote(ticketId, body);
      setNoteDraft('');
      setTicket((t) => ({ ...t, internalNotes: [...(t.internalNotes || []), note] }));
    } catch (err) { setNotice(err?.response?.data?.error || 'Could not add the note.'); }
  };

  if (gone) {
    return <Notice>{gone.reason === 'moved' ? `This chat was moved to ${gone.name || 'another admin'}` : GONE_TEXT[gone.reason] || GONE_TEXT.lost}</Notice>;
  }
  if (forbidden) {
    return (
      <Notice>
        <p>You haven't claimed this chat, so only a summary is available.</p>
        {summary && (
          <p className="mt-1 text-xs">
            {summary.restaurantName} · {label(summary.category)} · {summary.priority}
            {summary.claimedByName ? ` · Claimed by ${summary.claimedByName}` : ''}{summary.status ? ` · ${summary.status}` : ''}
          </p>
        )}
      </Notice>
    );
  }
  if (loading) return <p className="p-4 text-sm text-gray-500">Loading…</p>;
  if (!ticket) return <Notice>{notice || 'Could not load this chat.'}</Notice>;

  const status = ticket.status;
  const mine = me?.role === 'root' || ticket.claimedBy === me?.id;
  const canWrite = status === 'claimed' && mine && !locked;
  const r = ticket.restaurant || {};
  // Same check as the route guard: a chat-only admin (no `restaurants`) would
  // be bounced to the Command Center, so they get the name without a link.
  const detailPath = r._id ? `/superadmin/restaurants/${r._id}` : null;
  const canOpenDetail = detailPath && canAccess(me, detailPath);
  const notes = ticket.internalNotes || [];

  return (
    <section className="flex min-h-0 flex-col rounded-lg border bg-white" aria-label="Thread">
      <header className="space-y-2 border-b p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {canOpenDetail ? <Link to={detailPath} className="font-medium text-indigo-700 underline">{r.name}</Link> : <span className="font-medium">{r.name || ticket.restaurantName}</span>}
            <p className="text-xs text-gray-500">{[r.plan?.tier, r.segment, status].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={resolve} disabled={status !== 'claimed'} className="rounded bg-emerald-600 px-3 py-1 text-xs text-white disabled:opacity-50">Resolve</button>
            <button type="button" onClick={release} disabled={status !== 'claimed'} className="rounded border px-3 py-1 text-xs disabled:opacity-50">Release</button>
          </div>
        </div>
        <div className="flex gap-2 text-xs">
          <select aria-label="Category" value={ticket.category || 'uncategorised'} onChange={(e) => patch({ category: e.target.value })} className="rounded border px-1 py-0.5">
            {CATEGORIES.map((c) => <option key={c} value={c}>{label(c)}</option>)}
          </select>
          <select aria-label="Priority" value={ticket.priority || 'normal'} onChange={(e) => patch({ priority: e.target.value })} className="rounded border px-1 py-0.5">
            <option value="normal">normal</option>
            <option value="urgent">urgent</option>
          </select>
        </div>
        <ContactReveal ticketId={ticketId} />
        <div role="tablist" className="flex gap-3 text-sm">
          <button type="button" role="tab" aria-selected={tab === 'chat'} onClick={() => setTab('chat')} className={tab === 'chat' ? 'font-medium underline' : ''}>Chat</button>
          <button type="button" role="tab" aria-selected={tab === 'notes'} onClick={() => setTab('notes')} className={tab === 'notes' ? 'font-medium underline' : ''}>Internal notes ({notes.length})</button>
        </div>
      </header>

      {tab === 'notes' ? (
        <div className="flex-1 space-y-2 overflow-y-auto bg-amber-50 p-3">
          <p className="text-xs font-medium text-amber-800">Admin only. Never shown to the restaurant.</p>
          {notes.map((n, i) => (
            <div key={`${n.timestamp}-${i}`} className="rounded border border-amber-200 bg-white p-2 text-sm">
              <p className="whitespace-pre-wrap">{n.body}</p>
              <p className="text-[11px] text-gray-500">{n.addedByName}</p>
            </div>
          ))}
          <form onSubmit={addNote} className="flex gap-2">
            <input value={noteDraft} onChange={(e) => setNoteDraft(e.target.value.slice(0, MAX_BODY))} placeholder="Add a note…" className="flex-1 rounded border px-2 py-1 text-sm" />
            <button type="submit" disabled={!noteDraft.trim()} className="rounded bg-gray-900 px-3 py-1 text-sm text-white disabled:opacity-50">Add note</button>
          </form>
        </div>
      ) : (
        <>
          <ChatThread messages={messages} viewer="admin" onLoadOlder={loadOlder} onRetry={(m) => post(m.clientMsgId)} />
          {notice && <p role="alert" className="px-3 text-xs text-red-600">{notice}</p>}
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
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple className="hidden" disabled={!canWrite}
                onChange={(e) => { attach(e.target.files); e.target.value = ''; }} />
            </label>
            <textarea value={draft} disabled={!canWrite} onChange={(e) => setDraft(e.target.value.slice(0, MAX_BODY))} rows={2} maxLength={MAX_BODY}
              placeholder={canWrite ? 'Reply to the restaurant…' : 'Reply unavailable for this chat'} aria-label="Reply" className="flex-1 resize-none rounded border px-2 py-1 text-sm disabled:bg-gray-100"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e); }} />
            <button type="submit" disabled={!canWrite || uploading > 0 || (!draft.trim() && !attachments.length)} className="rounded bg-indigo-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Send</button>
          </form>
        </>
      )}
    </section>
  );
}
