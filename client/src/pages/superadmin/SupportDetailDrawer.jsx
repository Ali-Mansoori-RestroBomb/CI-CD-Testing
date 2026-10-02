import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import SlaIndicator from '../../components/superadmin/SlaIndicator.jsx';
import HealthBadge from '../../components/superadmin/HealthBadge.jsx';

const RESOLUTION_TYPES = [
  { value: 'refund', label: 'Refund' },
  { value: 'apology', label: 'Apology' },
  { value: 'warning_issued', label: 'Warning Issued' },
  { value: 'bug_fixed', label: 'Bug Fixed' },
  { value: 'feature_noted', label: 'Feature Noted' },
  { value: 'no_action', label: 'No Action' },
];

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function SupportDetailDrawer({ item, onClose, onUpdated }) {
  const navigate = useNavigate();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [noteBody, setNoteBody] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [resolutionType, setResolutionType] = useState('');
  const [resolutionSummary, setResolutionSummary] = useState('');

  const isTicket = item.type === 'ticket';
  const isChat = isTicket && (detail?.channel || item.channel) === 'chat';
  const basePath = `/superadmin/support-queue/${isTicket ? 'tickets' : 'complaints'}/${item._id}`;

  const fetchDetail = () => {
    api.get(basePath)
      .then(({ data }) => setDetail(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchDetail(); }, [item._id]);

  // Ticket status and assignment moved to Support Chat; the server answers 409 { supportChatUrl }.
  const sendToSupportChat = (err) => {
    const url = err?.response?.status === 409 && err.response.data?.supportChatUrl;
    if (url) navigate(url);
    return !!url;
  };

  const handleStatusChange = async (status) => {
    setSaving(true);
    try {
      await api.patch(basePath, { status });
      fetchDetail();
      onUpdated?.();
    } catch (err) { sendToSupportChat(err); }
    finally { setSaving(false); }
  };

  const handleResolve = async () => {
    setSaving(true);
    try {
      const payload = { status: 'resolved' };
      if (!isTicket) {
        if (resolutionType) payload.resolutionType = resolutionType;
        if (resolutionSummary.trim()) payload.resolutionSummary = resolutionSummary.trim();
      }
      await api.patch(basePath, payload);
      fetchDetail();
      onUpdated?.();
    } catch (err) { sendToSupportChat(err); }
    finally { setSaving(false); }
  };

  const handleAddNote = async () => {
    if (!noteBody.trim()) return;
    setSaving(true);
    try {
      await api.post(`${basePath}/notes`, { body: noteBody });
      setNoteBody('');
      fetchDetail();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  const handleAdminReply = async () => {
    if (!replyBody.trim()) return;
    setSaving(true);
    try {
      await api.post(`${basePath}/reply`, { body: replyBody });
      setReplyBody('');
      fetchDetail();
      onUpdated?.();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div
        className="relative h-full w-full max-w-xl overflow-y-auto bg-white/95 shadow-2xl backdrop-blur-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between bg-white/80 px-6 py-5 backdrop-blur-xl">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${
                isTicket ? 'bg-blue-500/10 text-blue-600' : 'bg-orange-500/10 text-orange-600'
              }`}>{item.type}</span>
              <SlaIndicator sla={detail?.sla || item.sla} />
            </div>
            <h2 className="mt-1 truncate text-lg font-semibold text-gray-900">
              {isTicket ? detail?.subject || item.subject : `${item.category?.replace(/_/g, ' ')} complaint`}
            </h2>
            <p className="text-[13px] text-gray-400">{item.restaurantName} · {elapsed(item.createdAt)}</p>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.04] text-gray-400 transition hover:bg-black/[0.08] hover:text-gray-600"
          >
            <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
          </div>
        ) : !detail ? (
          <div className="p-6 text-center text-gray-400">Failed to load details</div>
        ) : (
          <div className="space-y-5 px-6 pb-6">
            {/* Restaurant context */}
            <div className="rounded-2xl bg-black/[0.02] p-4">
              <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-gray-400">Restaurant Context</p>
              <div className="flex items-center gap-4 text-sm">
                <span className="text-gray-700">{detail.restaurantId?.name}</span>
                <HealthBadge score={detail.restaurantId?.healthScore} />
                {detail.restaurantId?.plan?.tier && (
                  <span className="text-xs text-gray-400 capitalize">{detail.restaurantId.plan.tier}</span>
                )}
              </div>
            </div>

            {/* Pattern alert */}
            {!isTicket && detail.patternCount >= 4 && (
              <div className="rounded-2xl bg-red-50 px-4 py-3">
                <p className="text-[13px] font-medium text-red-600">
                  Pattern detected: {detail.patternCount} "{detail.category?.replace(/_/g, ' ')}" complaints in 14 days
                </p>
              </div>
            )}

            {/* Description */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Description</p>
              <p className="whitespace-pre-wrap text-sm text-gray-700">{detail.description}</p>
            </div>

            {/* Complaint: order info + photos */}
            {!isTicket && detail.orderId && (
              <div className="rounded-2xl bg-black/[0.02] p-4">
                <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-gray-400">Order</p>
                <p className="text-sm text-gray-700">#{detail.orderId.orderNumber} · ₹{detail.orderId.total}</p>
              </div>
            )}

            {!isTicket && detail.photos?.length > 0 && (
              <div className="flex gap-2">
                {detail.photos.map((url, i) => (
                  <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="block h-20 w-20 overflow-hidden rounded-xl bg-gray-100">
                    <img src={url} alt="" className="h-full w-full object-cover" />
                  </a>
                ))}
              </div>
            )}

            {/* Ticket: message thread */}
            {isTicket && detail.messages?.length > 0 && (
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Conversation</p>
                <div className="space-y-2">
                  {detail.messages.map((m, i) => (
                    <div key={i} className={`rounded-2xl p-3 ${m.sender === 'admin' ? 'bg-blue-50' : 'bg-black/[0.02]'}`}>
                      <p className="mb-1 text-[11px] font-medium text-gray-500">{m.senderName} · {elapsed(m.timestamp)}</p>
                      <p className="whitespace-pre-wrap text-sm text-gray-700">{m.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Admin reply (tickets only) */}
            {isTicket && !isChat && detail.status !== 'resolved' && detail.status !== 'closed' && (
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Reply to Owner</p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Type reply..."
                    className="flex-1 rounded-full bg-black/[0.04] px-4 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                  />
                  <button
                    onClick={handleAdminReply}
                    disabled={saving || !replyBody.trim()}
                    className="rounded-full bg-blue-500 px-4 py-2 text-[13px] font-medium text-white transition hover:bg-blue-600 disabled:opacity-50"
                  >
                    Reply
                  </button>
                </div>
              </div>
            )}

            {/* Internal notes */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Internal Notes</p>
              {detail.internalNotes?.length > 0 && (
                <div className="mb-3 space-y-2">
                  {detail.internalNotes.map((n, i) => (
                    <div key={i} className="rounded-xl bg-amber-50 p-3">
                      <p className="text-sm text-gray-700">{n.body}</p>
                      <p className="mt-1 text-[11px] text-gray-400">{n.addedByName} · {elapsed(n.timestamp)}</p>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Add internal note..."
                  className="flex-1 rounded-full bg-black/[0.04] px-4 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                />
                <button
                  onClick={handleAddNote}
                  disabled={saving || !noteBody.trim()}
                  className="rounded-full bg-gray-900 px-4 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800 disabled:opacity-50"
                >
                  Add
                </button>
              </div>
            </div>

            {/* Actions */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Actions</p>
              {isChat && (
                <Link to={`/superadmin/support-chat?ticket=${item._id}`} className="inline-block rounded-full bg-indigo-500/10 px-4 py-2 text-[13px] font-medium text-indigo-600 transition hover:bg-indigo-500/20">
                  Open in Support Chat
                </Link>
              )}
              <div className="flex flex-wrap gap-2">
                {!isTicket && detail.status === 'open' && (
                  <button
                    onClick={() => handleStatusChange('investigating')}
                    disabled={saving}
                    className="rounded-full bg-amber-500/10 px-4 py-2 text-[13px] font-medium text-amber-600 transition hover:bg-amber-500/20 disabled:opacity-50"
                  >
                    Investigate
                  </button>
                )}
                {!isTicket && detail.status !== 'escalated' && detail.status !== 'resolved' && (
                  <button
                    onClick={() => handleStatusChange('escalated')}
                    disabled={saving}
                    className="rounded-full bg-red-500/10 px-4 py-2 text-[13px] font-medium text-red-600 transition hover:bg-red-500/20 disabled:opacity-50"
                  >
                    Escalate
                  </button>
                )}
                {!isChat && detail.status !== 'resolved' && detail.status !== 'closed' && (
                  <button
                    onClick={handleResolve}
                    disabled={saving}
                    className="rounded-full bg-emerald-500/10 px-4 py-2 text-[13px] font-medium text-emerald-600 transition hover:bg-emerald-500/20 disabled:opacity-50"
                  >
                    Resolve
                  </button>
                )}
              </div>

              {/* Resolution form for complaints */}
              {!isTicket && detail.status !== 'resolved' && (
                <div className="mt-3 space-y-2">
                  <select
                    value={resolutionType}
                    onChange={(e) => setResolutionType(e.target.value)}
                    className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                  >
                    <option value="">Resolution type (optional)</option>
                    {RESOLUTION_TYPES.map((rt) => <option key={rt.value} value={rt.value}>{rt.label}</option>)}
                  </select>
                  <input
                    type="text"
                    value={resolutionSummary}
                    onChange={(e) => setResolutionSummary(e.target.value)}
                    placeholder="Resolution summary (optional)"
                    maxLength={500}
                    className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
