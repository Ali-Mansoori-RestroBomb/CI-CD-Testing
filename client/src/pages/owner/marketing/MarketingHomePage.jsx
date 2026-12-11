import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import MarketingPage from './MarketingPage.jsx';
import { getMarketingStats, saveTodaySpecial, requestUpgrade } from '../../../api/marketingKit.js';
import TodaysMoveCard from './TodaysMoveCard.jsx';
import CompetitorRadarCard from './CompetitorRadarCard.jsx';

/* Inline icons (match app icon language: 24px viewBox, stroke 2) */
function StarIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
    </svg>
  );
}
function QrIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="4" y="4" width="6" height="6" rx="1" />
      <rect x="14" y="4" width="6" height="6" rx="1" />
      <rect x="4" y="14" width="6" height="6" rx="1" />
      <path strokeLinecap="round" d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17.5 20H20v-2.5" />
    </svg>
  );
}
function DownloadIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
    </svg>
  );
}
function CopyIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path strokeLinecap="round" d="M5 15V6a2 2 0 012-2h9" />
    </svg>
  );
}
function CheckIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4 10-10" />
    </svg>
  );
}
function LockIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V7a4 4 0 018 0v4" />
    </svg>
  );
}
function ScanIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M4 12h16" />
    </svg>
  );
}
function PenIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 4.5l3 3L8 19l-4 1 1-4L16.5 4.5z" />
    </svg>
  );
}
function PeopleIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="9" cy="8" r="3.25" />
      <path strokeLinecap="round" d="M3.5 19c.7-3 3-4.5 5.5-4.5s4.8 1.5 5.5 4.5M15.5 5.4a3.25 3.25 0 010 5.2M17.5 14.8c1.6.7 2.7 2 3 4.2" />
    </svg>
  );
}
function GiftIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 11h16v9a1 1 0 01-1 1H5a1 1 0 01-1-1v-9zM3 7h18v4H3V7zM12 7v14M12 7c-1.5 0-4-.5-4-2.5S10.5 2 12 4c1.5-2 4-1.5 4 .5S13.5 7 12 7z" />
    </svg>
  );
}

const PRESS = 'transition duration-150 active:scale-[0.98] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2';

function StatTile({ icon, label, value, sub, tone = 'gray' }) {
  const tones = {
    amber: 'bg-amber-50 text-amber-600',
    green: 'bg-green-50 text-green-600',
    blue: 'bg-sky-50 text-sky-600',
    pink: 'bg-pink-50 text-pink-500',
    gray: 'bg-gray-100 text-gray-500',
  };
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-card transition duration-200 hover:shadow-card-hover">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tones[tone]}`}>{icon}</span>
      <div className="min-w-0">
        <p className="text-xl font-bold leading-tight text-gray-900">{value}</p>
        <p className="truncate text-xs text-gray-500">{label}</p>
        {sub ? <p className="truncate text-[11px] text-gray-400">{sub}</p> : null}
      </div>
    </div>
  );
}

const UPSELL_ITEMS = [
  { key: 'qr', title: 'QR ordering', line: 'Customers order from the table — no waiter round-trips.' },
  { key: 'pos', title: 'POS + billing', line: 'GST bills, split payments, cash register — one counter screen.' },
  { key: 'kds', title: 'Kitchen display', line: 'Orders flow straight to the kitchen, nothing gets missed.' },
  { key: 'inventory', title: 'Inventory', line: 'Know your stock, stop leakage, auto-hide sold-out dishes.' },
  { key: 'ai', title: 'AI insights', line: 'Your restaurant answers questions: what sells, when, to whom.' },
];

function AttributionCard({ restaurantId, isGrowthPlus }) {
  const [a, setA] = useState(null);
  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/marketing/attribution`)
      .then(({ data }) => setA(data.attribution))
      .catch(() => {});
  }, [restaurantId]);

  if (!a) return null;
  const hasValue = a.returnVisits > 0 || a.newCustomers > 0;

  return (
    <section className="mb-6 overflow-hidden rounded-2xl border border-green-100 bg-gradient-to-br from-green-50 to-emerald-50 p-5 shadow-card">
      <p className="text-xs font-semibold uppercase tracking-wide text-green-700">What your marketing did — last 30 days</p>
      {!hasValue ? (
        <p className="mt-1 text-sm text-gray-500">
          Once customers start redeeming rewards, you'll see what your marketing brought back — the story you show at renewal time.
        </p>
      ) : isGrowthPlus ? (
        <>
          <p className="mt-1 text-3xl font-bold text-gray-900">
            ~₹{a.estimatedValue.toLocaleString('en-IN')}
            <span className="ml-2 text-sm font-medium text-gray-500">in return visits</span>
          </p>
          <p className="mt-1 text-sm text-gray-600">
            {a.returnVisits} customer{a.returnVisits === 1 ? '' : 's'} came back and redeemed · {a.newCustomers} new captured · {a.reviewsPosted} reviews posted · {a.followsGained} new followers
          </p>
        </>
      ) : (
        <>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-2xl font-bold text-gray-900">
            <span>{a.returnVisits} came back</span>
            <span className="text-gray-300">·</span>
            <span>{a.newCustomers} new</span>
            <span className="text-gray-300">·</span>
            <span>{a.reviewsPosted} reviews</span>
            <span className="text-gray-300">·</span>
            <span>{a.followsGained} follows</span>
          </p>
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/70 px-3 py-1.5 text-[11px] font-medium text-green-800">
            <LockIcon className="h-3.5 w-3.5" />
            See the ₹ value each visit brings back on Growth+ — it reads your real bills from the POS.
          </p>
        </>
      )}
    </section>
  );
}

function GoogleHealthCard({ restaurantId, embedded = false }) {
  const [health, setHealth] = useState(null);
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/marketing/google-health`)
      .then(({ data }) => { setHealth(data.health); setReason(data.reason || ''); })
      .catch(() => {});
  }, [restaurantId]);

  if (!health && reason !== 'no_place_id' && reason !== 'not_fetched') return null;

  const score = health?.score ?? null;
  const tone = score == null ? '#9CA3AF' : score >= 75 ? '#16A34A' : score >= 45 ? '#D97706' : '#DC2626';

  return (
    <section className={`${embedded ? '' : 'mb-6'} rounded-2xl border border-gray-100 bg-white p-5 shadow-card`}>
      <div className="flex items-center gap-4">
        <div className="relative h-16 w-16 shrink-0">
          <svg viewBox="0 0 36 36" className="h-16 w-16 -rotate-90">
            <circle cx="18" cy="18" r="15.5" fill="none" stroke="#F3F4F6" strokeWidth="4" />
            {score != null ? (
              <circle
                cx="18" cy="18" r="15.5" fill="none" stroke={tone} strokeWidth="4" strokeLinecap="round"
                strokeDasharray={`${(score / 100) * 97.4} 97.4`}
              />
            ) : null}
          </svg>
          <span className="absolute inset-0 flex items-center justify-center text-lg font-bold text-gray-900">
            {score != null ? score : '—'}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-gray-900">Google health</h2>
          {health ? (
            <p className="text-sm text-gray-600">This week's fix: {health.fixes[0] || 'Looking great — keep the reviews flowing.'}</p>
          ) : (
            <p className="text-sm text-gray-500">
              {reason === 'no_place_id'
                ? 'Add your Google Place ID in Settings to get your score.'
                : 'Tap "Refresh Google data" on the Reviews page to get your score.'}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

export default function MarketingHomePage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  /** Upgrade cards only make sense on the entry tier. */
  const isMarketingTier = restaurant?.plan?.tier === 'marketing';
  /** ₹ attribution reads real bills from the POS — Growth+ only; below that we show reach counts + an upgrade nudge. */
  const isGrowthPlus = ['growth', 'pro', 'enterprise', 'custom'].includes(restaurant?.plan?.tier);

  const [stats, setStats] = useState(null);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [special, setSpecial] = useState('');
  const [savingSpecial, setSavingSpecial] = useState(false);
  const [specialSaved, setSpecialSaved] = useState(false);
  const [upgradeState, setUpgradeState] = useState('idle');
  const [copied, setCopied] = useState('');
  const [downloading, setDownloading] = useState(false);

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
      setSpecialSaved(true);
      setTimeout(() => setSpecialSaved(false), 2500);
    } catch {
      setMessage({ type: 'error', text: 'Could not save the special.' });
    } finally {
      setSavingSpecial(false);
    }
  }

  async function handleCopy(which, url) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(which);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      setMessage({ type: 'error', text: 'Could not copy — long-press the link to copy it.' });
    }
  }

  function handleDownloadQrs() {
    setDownloading(true);
    axios
      .get(`/restaurants/${restaurantId}/marketing/qr-pdf`, { responseType: 'blob' })
      .then(({ data }) => {
        const url = URL.createObjectURL(data);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'my-qr-codes.pdf';
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch(() => setMessage({ type: 'error', text: 'Could not download the QR PDF.' }))
      .finally(() => setDownloading(false));
  }

  async function handleUpgrade(planName) {
    setUpgradeState('sending');
    try {
      await requestUpgrade(restaurantId, { interest: planName });
      setUpgradeState('sent');
    } catch {
      setUpgradeState('idle');
      setMessage({ type: 'error', text: 'Could not send the request, please try again.' });
    }
  }

  const firstName = (user?.name || '').split(' ')[0];

  return (
    <MarketingPage className="pb-10">
      <header className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">
          {firstName ? `Namaste, ${firstName}` : 'Your Marketing Kit'}
        </h1>
        <p className="mt-1 text-sm text-gray-500">Reviews, followers and customers — growing every day.</p>
      </header>

      {message.text ? (
        <Alert variant={message.type === 'error' ? 'error' : 'success'} className="mb-4">{message.text}</Alert>
      ) : null}

      {/* Today's move — live weather/festival-aware suggestion */}
      <TodaysMoveCard />

      {/* Competitor radar — how you compare nearby on Google */}
      <CompetitorRadarCard />

      {/* Today's special — the one daily action, up top */}
      <section className="mb-6 rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-white p-5 shadow-card">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Today's special</h2>
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-700">Do this daily</span>
        </div>
        <p className="mb-3 text-sm text-gray-500">Change it each morning — it shows on top of your QR menu and keeps it fresh.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            value={special}
            onChange={(e) => setSpecial(e.target.value)}
            maxLength={200}
            placeholder="e.g. Adrak chai + bun maska @ 99"
            className="min-h-[44px] flex-1 rounded-xl border border-gray-300 px-4 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
          />
          <button
            onClick={handleSaveSpecial}
            disabled={savingSpecial}
            className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-6 py-2.5 text-sm font-semibold text-white disabled:opacity-60 ${specialSaved ? 'bg-green-600' : 'bg-gray-900 hover:bg-gray-800'} ${PRESS}`}
          >
            {specialSaved ? (<><CheckIcon className="h-4 w-4" /> Live on menu</>) : savingSpecial ? 'Saving…' : 'Save'}
          </button>
        </div>
      </section>

      {/* Stats */}
      {stats ? (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <StatTile tone="blue" icon={<ScanIcon className="h-5 w-5" />} label="Scans today" value={stats.today.scans} sub={`${stats.week.scans} this week`} />
          <StatTile tone="amber" icon={<PenIcon className="h-5 w-5" />} label="Reviews today" value={stats.today.reviews} sub={`${stats.week.reviews} this week`} />
          <StatTile tone="green" icon={<StarIcon className="h-5 w-5" />} label="Posted to Google" value={stats.today.googleClicks} sub={`${stats.week.googleClicks} this week`} />
          <StatTile tone="blue" icon={<PeopleIcon className="h-5 w-5" />} label="Customers" value={stats.totals.customers} sub={`${stats.totals.optIns} on WhatsApp`} />
          <StatTile tone="pink" icon={<GiftIcon className="h-5 w-5" />} label="Follows claimed" value={stats.totals.followsClaimed} />
          <StatTile tone="green" icon={<CheckIcon className="h-5 w-5" />} label="Rewards used" value={stats.totals.vouchersRedeemed} sub={`${stats.totals.vouchersIssued} given`} />
        </div>
      ) : (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-[74px] animate-pulse rounded-2xl bg-gray-100" />
          ))}
        </div>
      )}

      {/* Value of marketing */}
      <AttributionCard restaurantId={restaurantId} isGrowthPlus={isGrowthPlus} />

      {/* Google — health + rating together */}
      <div className={`mb-6 grid gap-4 ${stats?.google ? 'md:grid-cols-2' : ''}`}>
        <GoogleHealthCard restaurantId={restaurantId} embedded />
        {stats?.google ? (
          <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-card">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-500">
                <StarIcon className="h-6 w-6" />
              </span>
              <div className="flex-1">
                <p className="text-xl font-bold text-gray-900">
                  {stats.google.rating ?? '—'}
                  <span className="ml-1.5 text-sm font-normal text-gray-500">on Google · {stats.google.reviewCount ?? '—'} reviews</span>
                </p>
                <p className="text-xs text-gray-400">
                  Updated {stats.google.fetchedAt ? new Date(stats.google.fetchedAt).toLocaleDateString('en-IN') : 'never'}
                </p>
              </div>
            </div>
            <Link to="/marketing-kit/reviews" className={`mt-3 inline-block rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 ${PRESS}`}>
              See reviews
            </Link>
          </section>
        ) : null}
      </div>

      {/* Your QR codes */}
      <section className="mb-6 overflow-hidden rounded-2xl border border-primary-100 bg-gradient-to-br from-primary-50 to-amber-50 p-5 shadow-card">
        <div className="mb-4 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-primary-600 shadow-sm">
            <QrIcon className="h-6 w-6" />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Your QR codes</h2>
            <p className="text-xs text-gray-500">Print them, or share the links anywhere — WhatsApp, Instagram bio, anywhere.</p>
          </div>
        </div>

        <div className="mb-4 grid gap-2 sm:grid-cols-2">
          {[
            { key: 'review', label: 'Rate-us QR (table stand)', url: stats?.links?.reviewUrl },
            { key: 'menu', label: 'Menu QR (table tent)', url: stats?.links?.menuUrl },
          ].map((l) => (
            <div key={l.key} className="flex items-center gap-2 rounded-xl bg-white/80 p-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-gray-800">{l.label}</p>
                <p className="truncate text-[11px] text-gray-400">{l.url || '…'}</p>
              </div>
              <button
                onClick={() => l.url && handleCopy(l.key, l.url)}
                aria-label={`Copy ${l.label} link`}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${copied === l.key ? 'border-green-200 bg-green-50 text-green-600' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'} ${PRESS}`}
              >
                {copied === l.key ? <CheckIcon className="h-5 w-5" /> : <CopyIcon className="h-5 w-5" />}
              </button>
            </div>
          ))}
        </div>

        <button
          onClick={handleDownloadQrs}
          disabled={downloading}
          className={`flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-3 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60 sm:w-auto ${PRESS}`}
        >
          <DownloadIcon className="h-4 w-4" />
          {downloading ? 'Preparing PDF…' : 'Download print-ready QRs (PDF)'}
        </button>
      </section>

      {/* Upsell — entry tier only */}
      {isMarketingTier ? (
      <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-card">
        <h2 className="text-lg font-semibold text-gray-900">More from RestroBomb</h2>
        <p className="mb-4 text-sm text-gray-500">Everything below runs on this same account — your menu and customers carry over instantly.</p>
        <ul className="mb-4 grid gap-3 sm:grid-cols-2">
          {UPSELL_ITEMS.map((item) => (
            <li key={item.key} className="flex items-start gap-3 rounded-xl border border-gray-100 bg-gray-50 p-3 transition duration-200 hover:bg-gray-100">
              <span className="mt-0.5 text-gray-400"><LockIcon className="h-4 w-4" /></span>
              <div>
                <p className="text-sm font-semibold text-gray-900">{item.title}</p>
                <p className="text-xs text-gray-500">{item.line}</p>
              </div>
            </li>
          ))}
        </ul>
        {upgradeState === 'sent' ? (
          <Alert variant="success">
            Got it — our team will call you shortly to switch you over. Your Marketing Kit, menu, customers and QR codes all carry over exactly as they are.
          </Alert>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              {
                name: 'Starter',
                price: '₹6,500 / year',
                line: 'QR ordering + POS billing + your full Marketing Kit.',
              },
              {
                name: 'Growth',
                price: '₹20,000 / year',
                line: 'Everything: KDS, inventory, delivery, AI insights + your full Marketing Kit.',
                highlight: true,
              },
            ].map((p) => (
              <div
                key={p.name}
                className={`rounded-xl border-2 p-4 ${p.highlight ? 'border-primary-300 bg-primary-50/50' : 'border-gray-200 bg-white'}`}
              >
                <div className="flex items-baseline justify-between">
                  <p className="text-base font-bold text-gray-900">{p.name}</p>
                  <p className="text-sm font-semibold text-gray-700">{p.price}</p>
                </div>
                <p className="mt-1 text-xs text-gray-500">{p.line}</p>
                <p className="mt-1 text-[11px] font-medium text-green-700">Marketing Kit included — nothing is lost in the switch.</p>
                <button
                  onClick={() => handleUpgrade(`${p.name} (${p.price})`)}
                  disabled={upgradeState === 'sending'}
                  className={`mt-3 min-h-[44px] w-full rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-60 ${p.highlight ? 'bg-primary-600 text-white hover:bg-primary-700' : 'border border-gray-300 bg-white text-gray-800 hover:bg-gray-50'} ${PRESS}`}
                >
                  {upgradeState === 'sending' ? 'Sending…' : `Switch to ${p.name}`}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
      ) : null}
    </MarketingPage>
  );
}
