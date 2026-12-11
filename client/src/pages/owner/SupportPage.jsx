import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';

const CATEGORIES = [
  { value: 'billing', label: 'Billing' },
  { value: 'technical', label: 'Technical Issue' },
  { value: 'feature_request', label: 'Feature Request' },
  { value: 'plan_change', label: 'Plan Change' },
  { value: 'bug_report', label: 'Bug Report' },
  { value: 'other', label: 'Other' },
];

const STATUS_STYLES = {
  open: 'bg-blue-50 text-blue-600',
  claimed: 'bg-amber-50 text-amber-600',
  resolved: 'bg-emerald-50 text-emerald-600',
  closed: 'bg-gray-100 text-gray-500',
};

// Server statuses: open | claimed | resolved | closed. `claimed` reads as in progress to the restaurant.
const STATUS_LABELS = { claimed: 'in progress' };
const statusLabel = (s) => STATUS_LABELS[s] || s?.replace(/_/g, ' ');
const isWebUrl = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/* ─── Ticket List ────────────────────────────────────────── */
function TicketList({ restaurantId, onSelect, onCreate }) {
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get(`/restaurants/${restaurantId}/support/tickets`)
      .then(({ data }) => setTickets(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [restaurantId]);

  if (loading) return <div className="py-12 text-center text-gray-400">Loading...</div>;

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Help & Support</h1>
          <p className="mt-0.5 text-sm text-gray-400">{tickets.length} ticket{tickets.length !== 1 ? 's' : ''}</p>
        </div>
        <button
          onClick={onCreate}
          className="flex h-9 items-center gap-2 rounded-full bg-gray-900 px-5 text-[13px] font-medium text-white transition hover:bg-gray-800 active:scale-[0.97]"
        >
          <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
          New Ticket
        </button>
      </div>

      {tickets.length === 0 ? (
        <div className="rounded-2xl bg-black/[0.02] py-16 text-center">
          <p className="text-sm text-gray-400">No support tickets yet</p>
          <p className="mt-1 text-xs text-gray-300">Raise one if you need help</p>
        </div>
      ) : (
        <div className="space-y-2">
          {tickets.map((t) => (
            <button
              key={t._id}
              onClick={() => onSelect(t._id)}
              className="flex w-full items-center gap-4 rounded-2xl bg-white p-4 text-left shadow-sm transition hover:shadow-md"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-medium text-gray-900">{t.subject}</p>
                  {t.hasUnread && <span className="h-2 w-2 rounded-full bg-blue-500" />}
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs text-gray-400">
                  <span className="capitalize">{t.category?.replace(/_/g, ' ')}</span>
                  <span>·</span>
                  <span>{elapsed(t.createdAt)}</span>
                </div>
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${STATUS_STYLES[t.status] || STATUS_STYLES.open}`}>
                {statusLabel(t.status)}
              </span>
              <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24" className="flex-shrink-0 text-gray-300"><path strokeLinecap="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" /></svg>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ─── New Ticket Form ─────────────────────────────────────── */
function NewTicketForm({ restaurantId, onBack, onCreated }) {
  const [form, setForm] = useState({ category: 'technical', subject: '', description: '', priority: 'normal' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.subject.trim() || !form.description.trim()) return;
    setSaving(true);
    setError('');
    try {
      await api.post(`/restaurants/${restaurantId}/support/tickets`, form);
      onCreated();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create ticket');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <button onClick={onBack} className="mb-4 flex items-center gap-1 text-xs text-gray-400 hover:text-gray-600">
        <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
        Back
      </button>
      <h2 className="mb-6 text-xl font-semibold text-gray-900">Raise a Ticket</h2>

      {error && <div className="mb-4 rounded-2xl bg-red-50 px-4 py-3 text-[13px] text-red-600">{error}</div>}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Category</label>
          <select
            value={form.category}
            onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
          >
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </div>

        <div>
          <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Subject</label>
          <input
            type="text"
            maxLength={150}
            value={form.subject}
            onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
            placeholder="Brief summary of your issue"
            className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
            required
          />
        </div>

        <div>
          <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Description</label>
          <textarea
            maxLength={2000}
            rows={5}
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            placeholder="Describe the issue in detail..."
            className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
            required
          />
        </div>

        <div>
          <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Priority</label>
          <div className="flex gap-3">
            {['normal', 'urgent'].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setForm((f) => ({ ...f, priority: p }))}
                className={`rounded-full px-4 py-2 text-[13px] font-medium capitalize transition ${
                  form.priority === p
                    ? p === 'urgent' ? 'bg-red-500/10 text-red-600' : 'bg-gray-900 text-white'
                    : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full rounded-full bg-gray-900 py-3 text-sm font-medium text-white transition hover:bg-gray-800 active:scale-[0.99] disabled:opacity-50"
        >
          {saving ? 'Submitting...' : 'Submit Ticket'}
        </button>
      </form>
    </div>
  );
}

/* ─── Ticket Detail ───────────────────────────────────────── */
function TicketDetail({ restaurantId, ticketId, onBack }) {
  const [ticket, setTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [showSatisfaction, setShowSatisfaction] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');

  const fetchTicket = () => {
    api.get(`/restaurants/${restaurantId}/support/tickets/${ticketId}`)
      .then(({ data }) => setTicket(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchTicket(); }, [ticketId]);

  const handleReply = async (e) => {
    e.preventDefault();
    if (!reply.trim()) return;
    setSending(true);
    try {
      await api.post(`/restaurants/${restaurantId}/support/tickets/${ticketId}/reply`, { body: reply });
      setReply('');
      fetchTicket();
    } catch { /* ignore */ }
    finally { setSending(false); }
  };

  const handleSatisfaction = async () => {
    if (rating < 1) return;
    try {
      await api.post(`/restaurants/${restaurantId}/support/tickets/${ticketId}/satisfaction`, { rating, comment });
      fetchTicket();
      setShowSatisfaction(false);
    } catch { /* ignore */ }
  };

  if (loading) return <div className="py-12 text-center text-gray-400">Loading...</div>;
  if (!ticket) return <div className="py-12 text-center text-gray-400">Ticket not found</div>;

  const isResolved = ticket.status === 'resolved' || ticket.status === 'closed';

  return (
    <div>
      <button onClick={onBack} className="mb-4 flex items-center gap-1 text-xs text-gray-400 hover:text-gray-600">
        <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
        Back
      </button>

      <div className="mb-6">
        <div className="flex items-start justify-between">
          <h2 className="text-lg font-semibold text-gray-900">{ticket.subject}</h2>
          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${STATUS_STYLES[ticket.status] || ''}`}>
            {statusLabel(ticket.status)}
          </span>
        </div>
        <div className="mt-1 flex items-center gap-2 text-xs text-gray-400">
          <span className="capitalize">{ticket.category?.replace(/_/g, ' ')}</span>
          <span>·</span>
          <span>{ticket.priority}</span>
          <span>·</span>
          <span>{elapsed(ticket.createdAt)}</span>
          {ticket.assignedToName && <><span>·</span><span>Agent: {ticket.assignedToName}</span></>}
        </div>
      </div>

      <div className="mb-6 rounded-2xl bg-black/[0.02] p-5">
        <p className="whitespace-pre-wrap text-sm text-gray-700">{ticket.description}</p>
        {/* Tickets stored before the server validated screenshots may hold any string; link only http(s). */}
        {ticket.screenshots?.some(isWebUrl) && (
          <div className="mt-3 flex gap-2">
            {ticket.screenshots.filter(isWebUrl).map((url, i) => (
              <a key={i} href={url} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-500 underline">
                Screenshot {i + 1}
              </a>
            ))}
          </div>
        )}
      </div>

      {ticket.messages?.length > 0 && (
        <div className="mb-6 space-y-3">
          {ticket.messages.map((m, i) => (
            <div key={i} className={`rounded-2xl p-4 ${m.sender === 'owner' ? 'bg-black/[0.02]' : 'bg-blue-50'}`}>
              <p className="mb-1 text-xs font-medium text-gray-500">
                {m.senderName || m.sender} · {elapsed(m.timestamp)}
              </p>
              <p className="whitespace-pre-wrap text-sm text-gray-700">{m.body}</p>
            </div>
          ))}
        </div>
      )}

      {!isResolved && (
        <form onSubmit={handleReply} className="flex gap-3">
          <input
            type="text"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder="Type your reply..."
            className="flex-1 rounded-full bg-black/[0.04] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
            required
          />
          <button
            type="submit"
            disabled={sending}
            className="rounded-full bg-gray-900 px-5 py-2.5 text-[13px] font-medium text-white transition hover:bg-gray-800 disabled:opacity-50"
          >
            {sending ? 'Sending...' : 'Reply'}
          </button>
        </form>
      )}

      {isResolved && !ticket.satisfaction?.rating && !showSatisfaction && (
        <button
          onClick={() => setShowSatisfaction(true)}
          className="mt-4 w-full rounded-2xl bg-emerald-50 py-4 text-center text-sm font-medium text-emerald-600 transition hover:bg-emerald-100"
        >
          Rate your support experience
        </button>
      )}

      {showSatisfaction && (
        <div className="mt-4 rounded-2xl bg-black/[0.02] p-5">
          <p className="mb-3 text-sm font-medium text-gray-700">How was your support experience?</p>
          <div className="mb-3 flex gap-1">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                onClick={() => setRating(star)}
                className={`text-2xl transition ${star <= rating ? 'text-amber-400' : 'text-gray-200 hover:text-amber-300'}`}
              >
                ★
              </button>
            ))}
          </div>
          <textarea
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Optional comment..."
            className="mb-3 w-full rounded-xl bg-white px-4 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/10"
          />
          <button
            onClick={handleSatisfaction}
            disabled={rating < 1}
            className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800 disabled:opacity-50"
          >
            Submit Rating
          </button>
        </div>
      )}

      {ticket.satisfaction?.rating && (
        <div className="mt-4 rounded-2xl bg-black/[0.02] p-4 text-center">
          <p className="text-sm text-gray-500">You rated this {'★'.repeat(ticket.satisfaction.rating)}{'☆'.repeat(5 - ticket.satisfaction.rating)}</p>
          {ticket.satisfaction.comment && <p className="mt-1 text-xs text-gray-400">"{ticket.satisfaction.comment}"</p>}
        </div>
      )}
    </div>
  );
}

/* ─── Main Page ───────────────────────────────────────────── */
export default function SupportPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const { ticketId } = useParams();
  const navigate = useNavigate();
  const [view, setView] = useState(ticketId ? 'detail' : 'list');
  const [selectedTicketId, setSelectedTicketId] = useState(ticketId || null);

  useEffect(() => {
    if (ticketId) {
      setView('detail');
      setSelectedTicketId(ticketId);
    }
  }, [ticketId]);

  if (!restaurantId) return <div className="p-8 text-gray-400">No restaurant found</div>;

  if (view === 'new') {
    return (
      <div className="mx-auto max-w-xl px-4 py-8">
        <NewTicketForm
          restaurantId={restaurantId}
          onBack={() => setView('list')}
          onCreated={() => setView('list')}
        />
      </div>
    );
  }

  if (view === 'detail' && selectedTicketId) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8">
        <TicketDetail
          restaurantId={restaurantId}
          ticketId={selectedTicketId}
          onBack={() => { setView('list'); setSelectedTicketId(null); navigate('/support'); }}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <TicketList
        restaurantId={restaurantId}
        onSelect={(id) => { setSelectedTicketId(id); setView('detail'); }}
        onCreate={() => setView('new')}
      />
    </div>
  );
}
