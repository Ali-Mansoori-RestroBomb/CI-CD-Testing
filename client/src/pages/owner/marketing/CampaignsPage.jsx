import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../store/authStore.js';
import MarketingPage from './MarketingPage.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import axios from '../../../api/axiosInstance.js';
import {
  getBroadcasts,
  draftBroadcast,
  sendBroadcast,
  patchMarketingSettings,
  createEvent,
  getEvents,
  announceEvent,
  getCateringLeads,
  updateCateringLead,
} from '../../../api/marketingKit.js';

const EVENT_TEMPLATES = [
  { key: 'match_screening', label: 'Match screening' },
  { key: 'quiz_night', label: 'Quiz night' },
  { key: 'kitty_party', label: 'Kitty party' },
  { key: 'live_music', label: 'Live music' },
  { key: 'custom', label: 'Custom' },
];

const AUDIENCES = [
  { key: 'all', label: 'Everyone', line: 'All customers on WhatsApp' },
  { key: 'regulars', label: 'Regulars', line: '3+ visits' },
  { key: 'lapsed', label: 'Missing you', line: 'No visit in 30 days' },
];

const INPUT_CLS = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500';

export default function CampaignsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [searchParams] = useSearchParams();
  const initialTab = ['offers', 'winback', 'events', 'leads'].includes(searchParams.get('tab')) ? searchParams.get('tab') : 'offers';
  const [tab, setTab] = useState(initialTab); // offers | winback | events | leads
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [audience, setAudience] = useState('all');
  const [goal, setGoal] = useState('');
  const [offerText, setOfferText] = useState('');
  const [message, setMessage] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);

  const [winback, setWinback] = useState(null);
  const [savingWinback, setSavingWinback] = useState(false);

  const [events, setEvents] = useState([]);
  const [leads, setLeads] = useState([]);
  const [evt, setEvt] = useState({ template: 'quiz_night', title: '', eventDate: '', details: '' });
  const [creatingEvent, setCreatingEvent] = useState(false);

  const fetchEventsLeads = useCallback(() => {
    if (!restaurantId) return;
    getEvents(restaurantId).then((d) => setEvents(d.events)).catch(() => {});
    getCateringLeads(restaurantId).then((d) => setLeads(d.leads)).catch(() => {});
  }, [restaurantId]);

  useEffect(() => { fetchEventsLeads(); }, [fetchEventsLeads]);

  const fetchData = useCallback(() => {
    if (!restaurantId) return;
    getBroadcasts(restaurantId)
      .then((d) => {
        setData(d);
        if (!winback) setWinback(d.winback);
      })
      .catch(() => setError('Could not load campaigns.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Clear transient banners when switching tabs.
  useEffect(() => { setError(''); setNotice(''); }, [tab]);

  async function handleDraft() {
    setDrafting(true);
    setError('');
    try {
      const { message: draft } = await draftBroadcast(restaurantId, { goal, offerText });
      setMessage(draft);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not write the message.');
    } finally {
      setDrafting(false);
    }
  }

  async function handleSend() {
    const targeted = data?.audienceCounts?.[audience] ?? 0;
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Send this to ${targeted} customer${targeted === 1 ? '' : 's'} on WhatsApp?`)) return;
    setSending(true);
    setError('');
    try {
      await sendBroadcast(restaurantId, { audience, message });
      setNotice('Sending started — messages go out gradually to protect your WhatsApp number.');
      setMessage('');
      fetchData();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not send.');
    } finally {
      setSending(false);
    }
  }

  async function handleSaveWinback() {
    setSavingWinback(true);
    try {
      await patchMarketingSettings(restaurantId, { winback });
      setNotice('Win-back saved.');
    } catch {
      setError('Could not save win-back settings.');
    } finally {
      setSavingWinback(false);
    }
  }

  async function handleCreateEvent() {
    setCreatingEvent(true);
    setError('');
    try {
      await createEvent(restaurantId, evt);
      setEvt({ template: 'quiz_night', title: '', eventDate: '', details: '' });
      setNotice('Event created — invite written. Download the poster or announce it on WhatsApp.');
      fetchEventsLeads();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not create the event.');
    } finally {
      setCreatingEvent(false);
    }
  }

  async function handleAnnounce(eventId) {
    try {
      const d = await announceEvent(restaurantId, eventId);
      setNotice(`Invite going out to ${d.targeted} customers on WhatsApp.`);
      fetchEventsLeads();
      fetchData();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not announce.');
    }
  }

  function downloadPoster(eventId) {
    axios
      .get(`/restaurants/${restaurantId}/marketing/events/${eventId}/poster-pdf`, { responseType: 'blob' })
      .then(({ data: blob }) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'event-poster.pdf';
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch(() => setError('Could not download the poster.'));
  }

  async function markLead(leadId, status) {
    setLeads((ls) => ls.map((l) => (l._id === leadId ? { ...l, status } : l)));
    updateCateringLead(restaurantId, leadId, status).catch(() => fetchEventsLeads());
  }

  const capReached = data && data.monthUsed >= data.monthlyCap;
  const newLeads = leads.filter((l) => l.status === 'new').length;

  const TABS = [
    { key: 'offers', label: 'Offers' },
    { key: 'winback', label: 'Win-back' },
    { key: 'events', label: 'Events' },
    { key: 'leads', label: 'Leads', badge: newLeads },
  ];
  const TAB_TIPS = {
    offers: 'Keep offers rare and real — one good ₹ reason beats five "just checking in" pings.',
    winback: 'Set it once and forget it. The daily sweep quietly pulls back regulars who drifted away.',
    events: 'An event fills a slow night and gives regulars a reason to bring friends. We write the invite and poster.',
    leads: 'Reply within the hour — party enquiries convert far better while the plan is still fresh in their head.',
  };
  const monthUsed = data?.monthUsed ?? 0;
  const monthlyCap = data?.monthlyCap ?? 4;
  const usedPct = monthlyCap ? Math.min(100, (monthUsed / monthlyCap) * 100) : 0;

  return (
    <MarketingPage
      title="Campaigns"
      description="Bring your customers back — offers, events and win-back, all on WhatsApp."
    >
      {/* Tab bar */}
      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-gray-200">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`relative -mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
              tab === t.key ? 'border-primary-600 text-primary-700' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {t.label}
            {t.badge ? (
              <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-primary-600 px-1 text-[11px] font-bold text-white">
                {t.badge}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {error ? <Alert variant="error" className="mb-4">{error}</Alert> : null}
      {notice ? <Alert variant="success" className="mb-4">{notice}</Alert> : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
      {/* ── OFFERS ── */}
      {tab === 'offers' && (
        <>
          <Card title="Send an offer" className="mb-6">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm text-gray-500">Pick who gets it, then write the message.</p>
              <span className="rounded-full bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-500">
                {data ? `${data.monthUsed}/${data.monthlyCap} sent this month` : '—'}
              </span>
            </div>
            <div className="mb-4 grid gap-2 sm:grid-cols-3">
              {AUDIENCES.map((a) => {
                const on = audience === a.key;
                const count = data?.audienceCounts?.[a.key] ?? '—';
                return (
                  <button
                    key={a.key}
                    type="button"
                    onClick={() => setAudience(a.key)}
                    className={`rounded-xl border-2 p-3 text-left transition active:scale-[0.98] ${
                      on ? 'border-primary-500 bg-primary-50' : 'border-gray-200 bg-white hover:border-gray-300'
                    }`}
                  >
                    <p className="text-sm font-semibold text-gray-900">{a.label}</p>
                    <p className="text-xs text-gray-500">{a.line}</p>
                    <p className="mt-1 text-lg font-bold text-gray-900">{count}</p>
                  </button>
                );
              })}
            </div>

            <div className="mb-2 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
              <input className={INPUT_CLS} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Goal (e.g. fill Tuesday evening)" />
              <input className={INPUT_CLS} value={offerText} onChange={(e) => setOfferText(e.target.value)} placeholder="The offer (e.g. 20% off momos)" />
              <Button variant="secondary" loading={drafting} onClick={handleDraft} className="whitespace-nowrap">Write with AI</Button>
            </div>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={4}
              maxLength={1000}
              placeholder="Your WhatsApp message…"
              className={`${INPUT_CLS} mt-1`}
            />
            <p className="mb-3 text-right text-[11px] text-gray-400">{message.length}/1000</p>
            <Button
              onClick={handleSend}
              loading={sending}
              disabled={!message.trim() || !data?.whatsappConnected || capReached}
            >
              {capReached ? 'Monthly limit reached' : `Send to ${data?.audienceCounts?.[audience] ?? '…'} customers`}
            </Button>
          </Card>

          <Card title="Sent offers">
            {data?.broadcasts?.length ? (
              <ul className="divide-y divide-gray-100">
                {data.broadcasts.map((b) => (
                  <li key={b._id} className="py-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="line-clamp-2 flex-1 text-sm text-gray-800">{b.message}</p>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        b.status === 'done' ? 'bg-green-100 text-green-700' : b.status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'
                      }`}>
                        {b.status === 'sending' ? 'sending…' : b.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-gray-400">
                      {AUDIENCES.find((a) => a.key === b.audience)?.label || b.audience} · {b.counts?.sent ?? 0}/{b.counts?.targeted ?? 0} delivered
                      {b.counts?.blocked ? ` · ${b.counts.blocked} blocked` : ''} · {new Date(b.createdAt).toLocaleString('en-IN')}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-gray-500">No offers sent yet — your first is one tap away.</p>
            )}
          </Card>
        </>
      )}

      {/* ── WIN-BACK ── */}
      {tab === 'winback' && (
        <Card title="Auto win-back">
          <p className="mb-4 text-sm text-gray-500">
            Customers who haven't visited in a while automatically get a "we miss you" WhatsApp with a voucher. Fully hands-off — runs daily, never messages the same person twice in 45 days.
          </p>
          {winback ? (
            <div className="space-y-4">
              <label className="flex items-center gap-3 rounded-xl border-2 border-gray-200 p-3">
                <input
                  type="checkbox"
                  checked={winback.enabled}
                  onChange={(e) => setWinback((w) => ({ ...w, enabled: e.target.checked }))}
                  className="h-5 w-5 accent-primary-600"
                />
                <span>
                  <span className="block text-sm font-semibold text-gray-900">Turn on auto win-back</span>
                  <span className="block text-xs text-gray-500">The comeback machine runs while you sleep.</span>
                </span>
              </label>
              {winback.enabled ? (
                <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
                  <div>
                    <p className="mb-1 text-xs font-medium text-gray-600">Bring them back after</p>
                    <div className="flex items-center gap-2">
                      <input type="number" min="7" max="120" className={INPUT_CLS} value={winback.days} onChange={(e) => setWinback((w) => ({ ...w, days: e.target.value }))} />
                      <span className="text-sm text-gray-500">days</span>
                    </div>
                  </div>
                  <div>
                    <p className="mb-1 text-xs font-medium text-gray-600">The comeback offer</p>
                    <input className={INPUT_CLS} value={winback.offerText} onChange={(e) => setWinback((w) => ({ ...w, offerText: e.target.value }))} placeholder="10% off your next order" />
                  </div>
                </div>
              ) : null}
              <Button loading={savingWinback} onClick={handleSaveWinback}>Save win-back</Button>
            </div>
          ) : null}
        </Card>
      )}

      {/* ── EVENTS ── */}
      {tab === 'events' && (
        <>
          <Card title="Create an event" className="mb-6">
            <p className="mb-3 text-sm text-gray-500">
              Quiz nights, match screenings, kitty parties — we write the invite, make the poster, and collect RSVPs.
            </p>
            <div className="mb-3 flex flex-wrap gap-2">
              {EVENT_TEMPLATES.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setEvt((e) => ({ ...e, template: t.key }))}
                  className={`rounded-full border-2 px-3 py-1.5 text-xs font-semibold transition active:scale-95 ${
                    evt.template === t.key ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-gray-200 text-gray-600 hover:border-gray-300'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="mb-3 grid gap-3 sm:grid-cols-2">
              <input className={INPUT_CLS} value={evt.title} onChange={(e) => setEvt((v) => ({ ...v, title: e.target.value }))} placeholder="Event name (e.g. Chai & Quiz Night)" />
              <input type="datetime-local" className={INPUT_CLS} value={evt.eventDate} onChange={(e) => setEvt((v) => ({ ...v, eventDate: e.target.value }))} />
            </div>
            <input className={`${INPUT_CLS} mb-3`} value={evt.details} onChange={(e) => setEvt((v) => ({ ...v, details: e.target.value }))} placeholder="Details (entry, prizes, teams…)" />
            <Button loading={creatingEvent} disabled={!evt.title.trim() || !evt.eventDate} onClick={handleCreateEvent}>
              Create event + write invite
            </Button>
          </Card>

          <Card title="Your events">
            {events.length ? (
              <ul className="divide-y divide-gray-100">
                {events.map((e) => (
                  <li key={e._id} className="py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-gray-900">{e.title}</p>
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-500">
                        {new Date(e.eventDate).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                      </span>
                      <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-700">{e.going} going</span>
                      {e.status === 'announced' ? (
                        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-700">announced</span>
                      ) : null}
                      <span className="ml-auto flex gap-2">
                        <Button size="sm" variant="secondary" onClick={() => downloadPoster(e._id)}>Poster</Button>
                        {e.status !== 'announced' ? (
                          <Button size="sm" onClick={() => handleAnnounce(e._id)} disabled={!data?.whatsappConnected}>Announce</Button>
                        ) : null}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-gray-500">{e.inviteText}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-gray-500">No events yet — create one above and we'll write the invite for you.</p>
            )}
          </Card>
        </>
      )}

      {/* ── LEADS ── */}
      {tab === 'leads' && (
        <Card title="Party & bulk-order leads">
          {leads.length ? (
            <ul className="divide-y divide-gray-100">
              {leads.map((l) => (
                <li key={l._id} className="flex flex-wrap items-center gap-2 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-gray-900">
                      {l.name || 'Someone'} · {l.phone}
                      {l.people ? <span className="ml-1 text-xs font-normal text-gray-500">~{l.people} people</span> : null}
                    </p>
                    {l.note ? <p className="text-xs text-gray-500">{l.note}</p> : null}
                    <p className="text-[11px] text-gray-400">{new Date(l.createdAt).toLocaleString('en-IN')}</p>
                  </div>
                  {l.phone ? (
                    <a href={`https://wa.me/91${l.phone.replace(/\D/g, '').slice(-10)}`} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">WhatsApp</a>
                  ) : null}
                  {l.status === 'new' ? (
                    <Button size="sm" variant="secondary" onClick={() => markLead(l._id, 'contacted')}>Mark contacted</Button>
                  ) : (
                    <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-700">contacted</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-gray-500">
              Enquiries from the "Party / bulk order?" button on your menu land here — and ping your WhatsApp instantly.
            </p>
          )}
        </Card>
      )}
        </div>

        {/* Context rail */}
        <aside className="space-y-4 lg:sticky lg:top-4">
          {/* WhatsApp connection */}
          <div className={`rounded-2xl border p-4 shadow-card ${data?.whatsappConnected ? 'border-green-100 bg-green-50/50' : 'border-amber-200 bg-amber-50/60'}`}>
            <div className="flex items-center gap-2">
              <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${data?.whatsappConnected ? 'bg-green-100 text-green-600' : 'bg-amber-100 text-amber-600'}`}>
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 11.5a8.5 8.5 0 01-12.2 7.6L3 21l1.9-5.6A8.5 8.5 0 1121 11.5z" />
                </svg>
              </span>
              <p className="text-sm font-semibold text-gray-900">WhatsApp</p>
            </div>
            <p className="mt-2 text-xs text-gray-600">
              {data?.whatsappConnected
                ? 'Connected — offers, win-back and invites will go out from your number.'
                : 'Not connected yet. Broadcasts, win-back and event invites need it.'}
            </p>
            {!data?.whatsappConnected ? (
              <a href="/marketing-kit/settings" className="mt-2 inline-block text-xs font-semibold text-primary-700 hover:underline">
                Connect in Settings →
              </a>
            ) : null}
          </div>

          {/* This month */}
          <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-card">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-semibold text-gray-900">This month</p>
              <span className="text-xs text-gray-400">{monthUsed}/{monthlyCap} broadcasts</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100">
              <div className={`h-full rounded-full transition-all ${capReached ? 'bg-red-400' : 'bg-primary-500'}`} style={{ width: `${usedPct}%` }} />
            </div>
            <p className="mt-2 text-xs text-gray-500">
              {capReached ? 'Monthly limit reached — resets on the 1st.' : `${monthlyCap - monthUsed} left. We cap sends to keep your number safe from bans.`}
            </p>
          </div>

          {/* Contextual tip */}
          <div className="rounded-2xl border border-gray-100 bg-gray-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Tip</p>
            <p className="mt-1 text-xs leading-relaxed text-gray-600">{TAB_TIPS[tab]}</p>
          </div>
        </aside>
      </div>
    </MarketingPage>
  );
}
