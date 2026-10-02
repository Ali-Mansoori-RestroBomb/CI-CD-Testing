import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useSocket } from '../../hooks/useSocket.js';
import { useAuthStore } from '../../store/authStore.js';
import * as api from '../../api/supportChat.js';
import ChatThread from './ChatThread.jsx';

// Owner and manager only. Deliberately NOT plan-gated: a suspended or expired store may still ask for help.
const ALLOWED_ROLES = new Set(['owner', 'manager']);
// Full-screen operational surfaces where a floating button would cover controls.
const HIDDEN_PREFIXES = ['/kitchen', '/qsr-pos', '/captain', '/kds'];
const MAX_BODY = 2000;
const MAX_ATTACH = 3;
const MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_RE = /^image\/(png|jpe?g|webp|gif)$/;

const onHiddenPath = (pathname) => HIDDEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/**
 * Idempotent merge. A server message replaces its optimistic copy (matched by
 * clientMsgId, which the sender's own POST response and socket echo both carry),
 * is dropped if its _id is already present, and otherwise appends.
 */
export function mergeMessage(list, msg) {
  if (!msg) return list;
  if (msg._id && list.some((m) => m._id === msg._id)) return list;
  if (msg.clientMsgId) {
    const i = list.findIndex((m) => m.clientMsgId === msg.clientMsgId);
    if (i !== -1) { const next = list.slice(); next[i] = msg; return next; }
  }
  return [...list, msg];
}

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

  const [open, setOpen] = useState(false);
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
  const payloads = useRef(new Map()); // clientMsgId -> payload, so Retry resends the SAME id
  ticketRef.current = ticket;

  const load = useCallback(async () => {
    const d = await api.getOwnerChat(rid);
    setTicket(d.ticket || null); setMessages(d.messages || []); setHours(d.supportHours || null);
    setUnread(d.ticket?.ownerUnread || 0); setRated(false);
  }, [rid]);

  useEffect(() => { if (visible) load().catch(() => {}); }, [visible, load]);

  const ticketId = ticket?._id;
  useEffect(() => {
    if (open && ticketId) { api.markOwnerRead(rid)?.catch?.(() => {}); setUnread(0); }
  }, [open, ticketId, rid, messages.length]);

  useEffect(() => {
    if (!socket || !visible) return undefined;
    const onMessage = ({ message }) => {
      if (!message) return;
      setMessages((l) => mergeMessage(l, message));
      if (message.sender === 'admin' && !open) setUnread((n) => n + 1);
      if (!ticketRef.current) load().catch(() => {}); // first message came from another device
    };
    const onTicket = ({ ticket: t }) => {
      if (t) setTicket((cur) => (cur && cur._id === t._id ? { ...cur, ...t } : t));
    };
    const onReconnect = () => load().catch(() => {});
    socket.on('support:message', onMessage);
    socket.on('support:ticket_updated', onTicket);
    socket.on('connect', onReconnect);
    return () => {
      socket.off('support:message', onMessage);
      socket.off('support:ticket_updated', onTicket);
      socket.off('connect', onReconnect);
    };
  }, [socket, visible, open, load]);

  const post = useCallback(async (clientMsgId) => {
    const payload = payloads.current.get(clientMsgId);
    const mark = (patch) => setMessages((l) => l.map((m) => (m.clientMsgId === clientMsgId && !String(m._id).match(/^[a-f\d]{24}$/i) ? { ...m, ...patch } : m)));
    mark({ pending: true, failed: false });
    try {
      const r = await api.sendOwnerMessage(rid, payload);
      payloads.current.delete(clientMsgId);
      setMessages((l) => mergeMessage(l, r.message));
      if (r.ticket) setTicket((cur) => (cur && cur._id === r.ticket._id ? { ...cur, ...r.ticket } : r.ticket));
    } catch {
      mark({ pending: false, failed: true });
    }
  }, [rid]);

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
    setUploading((n) => n + ok.length);
    await Promise.all(ok.map(async (f) => {
      try {
        const { url } = await api.uploadOwnerAttachment(rid, f);
        setAttachments((a) => (a.length < MAX_ATTACH ? [...a, { url, name: f.name }] : a));
      } catch (err) {
        setNotice(uploadError(err));
      } finally {
        setUploading((n) => n - 1);
      }
    }));
  };

  const rate = async (n) => {
    setRated(true);
    try { await api.submitOwnerSatisfaction(rid, ticket._id, n); } catch { setRated(false); setNotice('Could not save your rating. Try again.'); }
  };

  const status = ticket?.status;
  const banner = status === 'open' ? "We've got your message. Someone from the team will join in a few minutes."
    : status === 'claimed' && ticket.claimedByName ? `${ticket.claimedByName} from RestroBomb joined` : null;
  const canSend = !uploading && (draft.trim() || attachments.length);

  return (
    <>
      <button type="button" aria-label="Help" onClick={() => setOpen((v) => !v)}
        className="fixed bottom-5 right-5 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg">
        ?{unread > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 text-xs">{unread}</span>}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex flex-col bg-white sm:inset-auto sm:bottom-20 sm:right-5 sm:h-[520px] sm:w-[360px] sm:rounded-xl sm:border sm:shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <p className="font-medium">RestroBomb help</p>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)}>✕</button>
          </div>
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
        </div>
      )}
    </>
  );
}
