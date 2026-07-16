import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../../../store/authStore.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { getMarketingStats, saveTodaySpecial, requestUpgrade } from '../../../api/marketingKit.js';

function StarIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
    </svg>
  );
}
function LockIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

const UPSELL_ITEMS = [
  { key: 'qr', title: 'QR ordering', line: 'Customers order from the table — no waiter round-trips.' },
  { key: 'pos', title: 'POS + billing', line: 'GST bills, split payments, cash register — one counter screen.' },
  { key: 'kds', title: 'Kitchen display', line: 'Orders flow straight to the kitchen, nothing gets missed.' },
  { key: 'inventory', title: 'Inventory', line: 'Know your stock, stop leakage, auto-hide sold-out dishes.' },
  { key: 'ai', title: 'AI insights', line: 'Your restaurant answers questions: what sells, when, to whom.' },
];

function Stat({ label, value, sub }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-card">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-gray-900">{value}</p>
      {sub ? <p className="text-xs text-gray-400">{sub}</p> : null}
    </div>
  );
}

export default function MarketingHomePage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [stats, setStats] = useState(null);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [special, setSpecial] = useState('');
  const [savingSpecial, setSavingSpecial] = useState(false);
  const [upgradeState, setUpgradeState] = useState('idle'); // idle | sending | sent

  const fetchStats = useCallback(() => {
    if (!restaurantId) return;
    getMarketingStats(restaurantId)
      .then((data) => {
        setStats(data);
        setSpecial(data.todaySpecial?.text || '');
      })
      .catch(() => setMessage({ type: 'error', text: 'Could not load stats.' }));
  }, [restaurantId]);

  useEffect(() => { fetchStats(); }, [fetchStats]);

  async function handleSaveSpecial() {
    setSavingSpecial(true);
    try {
      await saveTodaySpecial(restaurantId, special.trim());
      setMessage({ type: 'success', text: special.trim() ? "Today's special is live on your menu page." : 'Special cleared.' });
    } catch {
      setMessage({ type: 'error', text: 'Could not save the special.' });
    } finally {
      setSavingSpecial(false);
    }
  }

  async function handleUpgrade(interest) {
    setUpgradeState('sending');
    try {
      await requestUpgrade(restaurantId, { interest });
      setUpgradeState('sent');
    } catch {
      setUpgradeState('idle');
      setMessage({ type: 'error', text: 'Could not send the request, please try again.' });
    }
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Marketing Kit"
        description="Your reviews, followers and customers — growing every day."
      />
      {message.text ? (
        <Alert variant={message.type === 'error' ? 'error' : 'success'} className="mb-4">{message.text}</Alert>
      ) : null}

      {stats ? (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Scans today" value={stats.today.scans} sub={`${stats.week.scans} this week`} />
            <Stat label="Reviews today" value={stats.today.reviews} sub={`${stats.week.reviews} this week`} />
            <Stat label="Posted to Google" value={stats.today.googleClicks} sub={`${stats.week.googleClicks} this week`} />
            <Stat label="Customers" value={stats.totals.customers} sub={`${stats.totals.optIns} on WhatsApp`} />
            <Stat label="Follows claimed" value={stats.totals.followsClaimed} />
            <Stat label="Vouchers used" value={stats.totals.vouchersRedeemed} sub={`${stats.totals.vouchersIssued} issued`} />
          </div>

          {stats.google ? (
            <Card className="mb-6">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-500">
                  <StarIcon className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-xl font-bold text-gray-900">
                    {stats.google.rating ?? '—'}
                    <span className="ml-1 text-sm font-normal text-gray-500">
                      Google rating · {stats.google.reviewCount ?? '—'} reviews
                    </span>
                  </p>
                  <p className="text-xs text-gray-400">
                    Updated {stats.google.fetchedAt ? new Date(stats.google.fetchedAt).toLocaleString('en-IN') : 'never'} ·{' '}
                    <Link to="/marketing-kit/reviews" className="text-primary-600 underline">see reviews</Link>
                  </p>
                </div>
              </div>
            </Card>
          ) : null}
        </>
      ) : (
        <p className="mb-6 text-sm text-gray-400">Loading stats…</p>
      )}

      <Card title="Today's special" className="mb-6">
        <p className="mb-3 text-sm text-gray-500">Shows on top of your QR menu page. Change it every day.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            value={special}
            onChange={(e) => setSpecial(e.target.value)}
            maxLength={200}
            placeholder="e.g. Adrak chai + bun maska @ 99"
            className="flex-1 rounded-lg border border-gray-300 px-4 py-2 text-sm"
          />
          <Button onClick={handleSaveSpecial} loading={savingSpecial}>Save</Button>
        </div>
      </Card>

      <Card title="More from RestroBomb">
        <p className="mb-4 text-sm text-gray-500">
          Everything below runs on the same account — your menu and customers carry over instantly.
        </p>
        <ul className="mb-4 grid gap-3 sm:grid-cols-2">
          {UPSELL_ITEMS.map((item) => (
            <li key={item.key} className="flex items-start gap-3 rounded-lg border border-gray-100 bg-gray-50 p-3">
              <span className="mt-0.5 text-gray-400"><LockIcon className="h-4 w-4" /></span>
              <div>
                <p className="text-sm font-semibold text-gray-900">{item.title}</p>
                <p className="text-xs text-gray-500">{item.line}</p>
              </div>
            </li>
          ))}
        </ul>
        {upgradeState === 'sent' ? (
          <Alert variant="success">Got it — our team will call you shortly.</Alert>
        ) : (
          <Button onClick={() => handleUpgrade('')} loading={upgradeState === 'sending'}>
            Request upgrade
          </Button>
        )}
      </Card>
    </div>
  );
}
