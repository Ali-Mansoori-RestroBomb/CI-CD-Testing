import { useCallback, useEffect, useState } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import {
  getBroadcasts,
  draftBroadcast,
  sendBroadcast,
  patchMarketingSettings,
} from '../../../api/marketingKit.js';

const AUDIENCES = [
  { key: 'all', label: 'Everyone', line: 'All customers on WhatsApp' },
  { key: 'regulars', label: 'Regulars', line: '3+ visits' },
  { key: 'lapsed', label: 'Missing you', line: 'No visit in 30 days' },
];

const INPUT_CLS = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm';

export default function CampaignsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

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
      setNotice('Sending started — messages go out gradually to protect your WhatsApp number. Check back here for progress.');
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

  const capReached = data && data.monthUsed >= data.monthlyCap;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Campaigns"
        description="Bring your customers back — offers on WhatsApp, sent from your own number."
      />
      {error ? <Alert variant="error" className="mb-4">{error}</Alert> : null}
      {notice ? <Alert variant="success" className="mb-4">{notice}</Alert> : null}

      {data && !data.whatsappConnected ? (
        <Alert variant="warning" className="mb-4">
          Your WhatsApp isn't connected yet — broadcasts and win-back need it. Connect it from Settings → WhatsApp, then come back.
        </Alert>
      ) : null}

      <Card title="Send an offer" className="mb-6">
        <p className="mb-1 text-xs text-gray-400">
          {data ? `${data.monthUsed}/${data.monthlyCap} broadcasts used this month` : ''}
        </p>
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

        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <input className={INPUT_CLS} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Goal (e.g. fill Tuesday evening)" />
          <input className={INPUT_CLS} value={offerText} onChange={(e) => setOfferText(e.target.value)} placeholder="The offer (e.g. 20% off momos)" />
        </div>
        <Button variant="secondary" loading={drafting} onClick={handleDraft} className="mb-3">
          Write it with AI
        </Button>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={4}
          maxLength={1000}
          placeholder="Your WhatsApp message…"
          className={`${INPUT_CLS} mb-1`}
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

      <Card title="Auto win-back" className="mb-6">
        <p className="mb-3 text-sm text-gray-500">
          Customers who haven't visited in a while automatically get a "we miss you" WhatsApp with a voucher. Runs daily, never messages the same person twice in 45 days.
        </p>
        {winback ? (
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm text-gray-800">
              <input
                type="checkbox"
                checked={winback.enabled}
                onChange={(e) => setWinback((w) => ({ ...w, enabled: e.target.checked }))}
              />
              Turn on auto win-back
            </label>
            {winback.enabled ? (
              <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
                <div>
                  <p className="mb-1 text-xs font-medium text-gray-600">After how many days?</p>
                  <input
                    type="number" min="7" max="120"
                    className={INPUT_CLS}
                    value={winback.days}
                    onChange={(e) => setWinback((w) => ({ ...w, days: e.target.value }))}
                  />
                </div>
                <div>
                  <p className="mb-1 text-xs font-medium text-gray-600">The comeback offer</p>
                  <input
                    className={INPUT_CLS}
                    value={winback.offerText}
                    onChange={(e) => setWinback((w) => ({ ...w, offerText: e.target.value }))}
                    placeholder="10% off your next order"
                  />
                </div>
              </div>
            ) : null}
            <Button variant="secondary" loading={savingWinback} onClick={handleSaveWinback}>Save win-back</Button>
          </div>
        ) : null}
      </Card>

      <Card title="History">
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
          <p className="text-sm text-gray-500">No broadcasts yet — your first offer is one tap away.</p>
        )}
      </Card>
    </div>
  );
}
