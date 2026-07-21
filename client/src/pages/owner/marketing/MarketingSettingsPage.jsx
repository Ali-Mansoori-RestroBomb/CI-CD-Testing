import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant, useRefetchRestaurant } from '../../../context/RestaurantContext.jsx';
import WebAddressSection from '../settings/sections/WebAddressSection.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import MarketingPage from './MarketingPage.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import axios from '../../../api/axiosInstance.js';
import {
  patchMarketingSettings,
  getGoogleBusinessStatus,
  startGoogleBusinessConnect,
  getGoogleBusinessLocations,
  linkGoogleBusinessLocation,
  disconnectGoogleBusiness,
} from '../../../api/marketingKit.js';

function GoogleBusinessConnect({ restaurantId }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [locations, setLocations] = useState(null);
  const [msg, setMsg] = useState({ type: '', text: '' });

  const load = useCallback(() => {
    if (!restaurantId) return;
    getGoogleBusinessStatus(restaurantId).then(setStatus).catch(() => setStatus({ configured: false, connected: false }));
  }, [restaurantId]);
  useEffect(() => { load(); }, [load]);

  // Show the result of the OAuth callback redirect (?google=…), then clean the URL.
  useEffect(() => {
    const g = searchParams.get('google');
    if (!g) return;
    const map = {
      connected: { type: 'success', text: 'Google Business Profile connected.' },
      denied: { type: 'error', text: 'Connection cancelled.' },
      scope_missing: { type: 'error', text: 'Please allow the "manage business" permission to connect.' },
      no_refresh: { type: 'error', text: "Google didn't return a refresh token — try again and tap Allow." },
      error: { type: 'error', text: 'Could not connect to Google. Please try again.' },
    };
    if (map[g]) setMsg(map[g]);
    searchParams.delete('google');
    setSearchParams(searchParams, { replace: true });
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleConnect() {
    setBusy(true);
    try {
      const { authUrl } = await startGoogleBusinessConnect(restaurantId);
      window.location.href = authUrl; // full redirect to Google consent
    } catch (err) {
      setMsg({ type: 'error', text: err?.response?.data?.error || 'Could not start Google connect.' });
      setBusy(false);
    }
  }
  async function handleDisconnect() {
    setBusy(true);
    try { await disconnectGoogleBusiness(restaurantId); setLocations(null); await load(); setMsg({ type: 'success', text: 'Disconnected.' }); }
    catch { setMsg({ type: 'error', text: 'Could not disconnect.' }); }
    finally { setBusy(false); }
  }
  async function handleLoadLocations() {
    setBusy(true); setMsg({ type: '', text: '' });
    try { const d = await getGoogleBusinessLocations(restaurantId); setLocations(d.locations || []); }
    catch (err) { setMsg({ type: 'error', text: err?.response?.data?.error || 'Could not load locations — your Business Profile API access may still be pending Google approval.' }); }
    finally { setBusy(false); }
  }
  async function handlePick(loc) {
    setBusy(true);
    try { await linkGoogleBusinessLocation(restaurantId, { name: loc.name, title: loc.title }); setLocations(null); await load(); setMsg({ type: 'success', text: `Linked ${loc.title || 'location'}.` }); }
    catch { setMsg({ type: 'error', text: 'Could not link location.' }); }
    finally { setBusy(false); }
  }

  if (!status) return null;

  return (
    <div className="mt-5 border-t border-gray-100 pt-4">
      <p className="text-sm font-medium text-gray-800">Connect Google Business Profile</p>
      <p className="mb-2 text-xs text-gray-400">Reply to reviews in one tap and keep your Google info in sync — connect the Google account that manages this listing.</p>
      {msg.text ? <Alert variant={msg.type === 'error' ? 'error' : 'success'} className="mb-2">{msg.text}</Alert> : null}

      {!status.configured ? (
        <p className="text-xs text-gray-400">Google connect isn't enabled on the server yet.</p>
      ) : status.connected ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-700">
              <span className="h-2 w-2 rounded-full bg-green-500" /> Connected{status.locationTitle ? ` · ${status.locationTitle}` : ''}
            </span>
            <button type="button" onClick={handleLoadLocations} disabled={busy} className="rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50 disabled:opacity-50">Choose location</button>
            <button type="button" onClick={handleDisconnect} disabled={busy} className="rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50">Disconnect</button>
          </div>
          {locations ? (
            locations.length ? (
              <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
                {locations.map((l) => (
                  <li key={l.name} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-gray-800">{l.title || l.name}</p>
                      {l.address ? <p className="truncate text-xs text-gray-400">{l.address}</p> : null}
                    </div>
                    <button type="button" onClick={() => handlePick(l)} disabled={busy} className="shrink-0 rounded-lg bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Use this</button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-gray-400">No locations found on this Google account.</p>
          ) : null}
        </div>
      ) : (
        <button type="button" onClick={handleConnect} disabled={busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-800 transition hover:bg-gray-50 disabled:opacity-50">
          <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M23 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.2a5.3 5.3 0 01-2.3 3.5v2.9h3.7C21.8 18.9 23 15.9 23 12.3z" />
            <path fill="#34A853" d="M12 24c3.1 0 5.7-1 7.6-2.8l-3.7-2.9c-1 .7-2.4 1.1-3.9 1.1-3 0-5.5-2-6.4-4.8H1.7v3C3.6 21.3 7.5 24 12 24z" />
            <path fill="#FBBC05" d="M5.6 14.6a7.2 7.2 0 010-4.6v-3H1.7a12 12 0 000 10.6l3.9-3z" />
            <path fill="#EA4335" d="M12 4.8c1.7 0 3.2.6 4.4 1.7l3.3-3.3C17.7 1.2 15.1 0 12 0 7.5 0 3.6 2.7 1.7 6.9l3.9 3C6.5 7.1 9 4.8 12 4.8z" />
          </svg>
          {busy ? 'Redirecting…' : 'Connect Google'}
        </button>
      )}
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-gray-800">{label}</span>
      {hint ? <span className="block text-xs text-gray-400">{hint}</span> : null}
      <div className="mt-1">{children}</div>
    </label>
  );
}

const INPUT_CLS = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500';

const AI_PERSONAS = [
  { key: 'standard', name: 'Standard', line: 'Warm, professional replies' },
  { key: 'shayar', name: 'Shayar', line: 'Rhyming Hindi couplets' },
  { key: 'filmy', name: 'Filmy', line: 'Bollywood-dialogue flavour' },
  { key: 'nawabi', name: 'Nawabi', line: 'Royal Lucknowi tehzeeb' },
  { key: 'tapori', name: 'Tapori', line: 'Bindaas Mumbai style' },
];

const MENU_THEMES = [
  { key: 'lively', name: 'Lively', line: 'Colourful & playful — cafes, street food.', swatch: ['#FFF7EC', '#F97316', '#EC4899', '#14B8A6'] },
  { key: 'royal', name: 'Royal', line: 'Dark & gold — fine dining, lounges.', swatch: ['#171310', '#E8B44C', '#F5EFE7', '#221B14'] },
  { key: 'fresh', name: 'Fresh', line: 'Airy botanical — health cafes, bakeries.', swatch: ['#F6FAF4', '#1E3A2F', '#5A7A62', '#FFFFFF'] },
];

const BRAND_COLOURS = ['#E23744', '#1E88E5', '#6A1B9A', '#00897B', '#F4511E', '#C2185B', '#2E7D32', '#5D4037'];

const REWARD_MODES = [
  { key: 'custom', label: 'Custom' },
  { key: 'free_item', label: 'Free item' },
  { key: 'percent', label: '% off' },
  { key: 'flat', label: '₹ off' },
  { key: 'bogo', label: 'Buy 1 Get 1' },
];

const SMALL_INPUT = 'rounded-lg border border-gray-300 px-2.5 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500';

/**
 * Full-freedom reward builder — mirrors how the main-package offer builder is
 * organised (type + menu-item selection + value), but composes a plain reward
 * string (voucher redemption is manual). Controlled by the form's structured
 * `build` config so it re-hydrates exactly on reload; `text` is the generated
 * customer-facing string that the voucher uses. onChange(nextBuild, nextText).
 */
function RewardBuilder({ build, text, onChange, menuItems, placeholder }) {
  const mode = build?.mode || 'custom';
  const itemId = build?.itemId || '';
  const amt = build?.amt || '';
  const minBill = build?.minBill || '';
  const savedItemName = build?.itemName || '';

  const nameFor = (id) => menuItems.find((m) => String(m._id || m.id) === String(id))?.name
    || (String(id) === String(itemId) ? savedItemName : '');

  function composed(b) {
    if (b.mode === 'free_item') return b.itemId ? `Free ${b.itemName || nameFor(b.itemId)}` : '';
    if (b.mode === 'percent') return b.amt ? `${b.amt}% off your bill${b.minBill ? ` above ₹${b.minBill}` : ''}` : '';
    if (b.mode === 'flat') return b.amt ? `₹${b.amt} off${b.minBill ? ` above ₹${b.minBill}` : ''}` : '';
    if (b.mode === 'bogo') return b.itemId ? `Buy 1 Get 1 on ${b.itemName || nameFor(b.itemId)}` : '';
    return null;
  }

  function update(patch, explicitText) {
    const b = { mode, itemId, itemName: savedItemName, amt, minBill, ...patch };
    if ('itemId' in patch) b.itemName = nameFor(patch.itemId) || '';
    let t = text;
    if (b.mode === 'custom') t = explicitText !== undefined ? explicitText : text;
    else { const c = composed(b); if (c) t = c; }
    onChange(b, t);
  }

  const noMenu = !menuItems.length;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {REWARD_MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => update({ mode: m.key })}
            className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition active:scale-95 ${mode === m.key ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {mode === 'custom' ? (
        <input className={INPUT_CLS} value={text} onChange={(e) => update({ mode: 'custom' }, e.target.value)} placeholder={placeholder} />
      ) : null}

      {mode === 'free_item' || mode === 'bogo' ? (
        noMenu ? (
          <p className="text-xs text-gray-400">Your menu list isn't available here — use Custom to type the item name.</p>
        ) : (
          <select className={`${INPUT_CLS} bg-white`} value={itemId} onChange={(e) => update({ itemId: e.target.value })}>
            <option value="">Choose a menu item…</option>
            {menuItems.map((m) => (
              <option key={m._id || m.id} value={m._id || m.id}>{m.name}</option>
            ))}
          </select>
        )
      ) : null}

      {mode === 'percent' || mode === 'flat' ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            {mode === 'flat' ? <span className="text-sm text-gray-500">₹</span> : null}
            <input type="number" min="0" className={`${SMALL_INPUT} w-20`} value={amt} onChange={(e) => update({ amt: e.target.value })} placeholder={mode === 'flat' ? '50' : '10'} />
            {mode === 'percent' ? <span className="text-sm text-gray-500">% off</span> : <span className="text-sm text-gray-500">off</span>}
          </div>
          <span className="text-xs text-gray-400">min bill ₹</span>
          <input type="number" min="0" className={`${SMALL_INPUT} w-24`} value={minBill} onChange={(e) => update({ minBill: e.target.value })} placeholder="optional" />
        </div>
      ) : null}

      {mode !== 'custom' ? (
        <p className="text-xs text-gray-500">
          Customer sees: <span className="font-semibold text-gray-800">{text || '—'}</span>
        </p>
      ) : null}
    </div>
  );
}

/* Section icons — inline SVG, stroke 2, match the app icon language. */
function IconPalette({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3a9 9 0 100 18h1.5a2 2 0 001.6-3.2 2 2 0 011.6-3.2H19a2 2 0 002-2A9 9 0 0012 3z" />
      <circle cx="7.5" cy="10.5" r="1" fill="currentColor" /><circle cx="12" cy="7.5" r="1" fill="currentColor" /><circle cx="16.5" cy="10.5" r="1" fill="currentColor" />
    </svg>
  );
}
function IconStar({ className }) {
  return <svg className={className} viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" /></svg>;
}
function IconGift({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 11h16v9a1 1 0 01-1 1H5a1 1 0 01-1-1v-9zM3 7h18v4H3V7zM12 7v14M12 7c-1.5 0-4-.5-4-2.5S10.5 2 12 4c1.5-2 4-1.5 4 .5S13.5 7 12 7z" />
    </svg>
  );
}
function IconVoice({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M13 3L4 14h7l-2 7 9-11h-7l2-7z" />
    </svg>
  );
}

/** One settings block: label + description on the left, controls on the right. */
function SettingsSection({ icon, title, description, children }) {
  return (
    <section className="grid gap-4 px-5 py-6 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8 md:px-6">
      <div>
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gray-100 text-gray-500">{icon}</span>
          <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-gray-500">{description}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function buildForm(m = {}) {
  return {
    googleReviewUrl: m.googleReviewUrl || '',
    googlePlaceId: m.googlePlaceId || '',
    instagramHandle: m.instagramHandle || '',
    followRewardEnabled: m.followRewardEnabled !== false,
    followRewardText: m.followRewardText || '',
    followRewardExpiryDays: m.followRewardExpiryDays ?? 30,
    avgSpendPerVisit: m.avgSpendPerVisit ?? 250,
    dailyGoogleTarget: m.dailyGoogleTarget ?? 8,
    menuTheme: m.menuTheme || 'lively',
    menuAccent: m.menuAccent || '',
    aiPersona: m.aiPersona || 'standard',
    scratchTiers: {
      luckyText: m.scratchTiers?.luckyText || '',
      jackpotText: m.scratchTiers?.jackpotText || '',
    },
    rewardBuild: {
      main: normRewardSlot(m.rewardBuild?.main),
      lucky: normRewardSlot(m.rewardBuild?.lucky),
      jackpot: normRewardSlot(m.rewardBuild?.jackpot),
    },
  };
}

function normRewardSlot(s = {}) {
  return {
    mode: s?.mode || 'custom',
    itemId: s?.itemId || '',
    itemName: s?.itemName || '',
    amt: s?.amt || '',
    minBill: s?.minBill || '',
  };
}

export default function MarketingSettingsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const refetchRestaurant = useRefetchRestaurant();
  const restaurantId = user?.restaurantId;

  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null); // last-persisted snapshot for dirty check
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [menuItems, setMenuItems] = useState([]); // for the "Free item" reward picker

  useEffect(() => {
    if (!restaurant) return;
    const f = buildForm(restaurant.settings?.marketing || {});
    setForm(f);
    setSaved(JSON.stringify(f));
  }, [restaurant]);

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/menu/items`)
      .then(({ data }) => setMenuItems((data.items || data || []).filter((m) => m && m.name)))
      .catch(() => setMenuItems([]));
  }, [restaurantId]);

  const dirty = useMemo(() => form && saved && JSON.stringify(form) !== saved, [form, saved]);

  function set(key, value) {
    setForm((f) => ({ ...f, [key]: value }));
    setMessage({ type: '', text: '' });
  }

  async function handleSave() {
    setSaving(true);
    setMessage({ type: '', text: '' });
    try {
      await patchMarketingSettings(restaurantId, form);
      setSaved(JSON.stringify(form));
      setMessage({ type: 'success', text: 'Saved.' });
    } catch (err) {
      setMessage({ type: 'error', text: err?.response?.data?.error || 'Could not save.' });
    } finally {
      setSaving(false);
    }
  }

  if (!form) return <p className="text-sm text-gray-400">Loading…</p>;

  return (
    <MarketingPage className="pb-24">
      <div className="max-w-4xl">
      <PageHeader title="Settings" description="Your menu look, Google, rewards and AI voice — all in one place." />
      {message.text && !dirty ? (
        <Alert variant={message.type === 'error' ? 'error' : 'success'} className="mb-4">{message.text}</Alert>
      ) : null}

      <div className="divide-y divide-gray-100 overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-card">
        {/* Your web address (slug) */}
        <SettingsSection
          icon={
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
              <path d="M8.5 11.5a3 3 0 0 0 4.24 0l2.5-2.5a3 3 0 0 0-4.24-4.24l-1 1" />
              <path d="M11.5 8.5a3 3 0 0 0-4.24 0l-2.5 2.5a3 3 0 0 0 4.24 4.24l1-1" />
            </svg>
          }
          title="Your web address"
          description="The link behind your QR menu and review pages."
        >
          <WebAddressSection
            restaurant={restaurant}
            refetch={refetchRestaurant}
            notify={(type, text) => setMessage({ type, text })}
          />
        </SettingsSection>

        {/* Menu appearance */}
        <SettingsSection
          icon={<IconPalette className="h-4 w-4" />}
          title="Menu appearance"
          description="How your QR menu looks to customers — pick a theme and an optional brand colour."
        >
          <div className="grid gap-3 sm:grid-cols-3">
            {MENU_THEMES.map((t) => {
              const on = form.menuTheme === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => set('menuTheme', t.key)}
                  className={`rounded-xl border-2 p-3 text-left transition active:scale-[0.98] ${on ? 'border-primary-500 bg-primary-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}
                >
                  <div className="mb-2 flex gap-1">
                    {t.swatch.map((c) => <span key={c} className="h-5 w-5 rounded-full ring-1 ring-black/10" style={{ background: c }} />)}
                  </div>
                  <p className="text-sm font-semibold text-gray-900">{t.name}</p>
                  <p className="mt-0.5 text-xs text-gray-500">{t.line}</p>
                </button>
              );
            })}
          </div>

          <div className="mt-5 border-t border-gray-100 pt-4">
            <p className="text-sm font-medium text-gray-800">Brand colour</p>
            <p className="mb-2 text-xs text-gray-400">Tints buttons, highlights and headings. Leave on default for the theme's own look.</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => set('menuAccent', '')}
                className={`rounded-full border-2 px-4 py-2 text-xs font-semibold transition ${!form.menuAccent ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-gray-200 text-gray-600 hover:border-gray-300'}`}
              >
                Default
              </button>
              {BRAND_COLOURS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Use colour ${c}`}
                  onClick={() => set('menuAccent', c)}
                  className={`h-9 w-9 rounded-full ring-2 ring-offset-2 transition active:scale-90 ${form.menuAccent === c ? 'ring-gray-900' : 'ring-transparent hover:ring-gray-300'}`}
                  style={{ background: c }}
                />
              ))}
              <label className="flex cursor-pointer items-center gap-2 rounded-full border-2 border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:border-gray-300">
                <input type="color" value={form.menuAccent || '#F97316'} onChange={(e) => set('menuAccent', e.target.value.toUpperCase())} className="h-6 w-6 cursor-pointer appearance-none border-0 bg-transparent p-0" />
                Pick any
              </label>
            </div>
          </div>
        </SettingsSection>

        {/* Google reviews */}
        <SettingsSection
          icon={<IconStar className="h-4 w-4" />}
          title="Google reviews"
          description="Where happy customers post, and how fast we grow your rating."
        >
          <div className="space-y-4">
            <Field label="Google review link" hint="Where customers land to post their review. Search Google for 'get my review link', or set the Place ID below.">
              <input className={INPUT_CLS} value={form.googleReviewUrl} onChange={(e) => set('googleReviewUrl', e.target.value)} placeholder="https://search.google.com/local/writereview?placeid=…" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
              <Field label="Google Place ID" hint="Pulls your rating + recent reviews.">
                <input className={INPUT_CLS} value={form.googlePlaceId} onChange={(e) => set('googlePlaceId', e.target.value)} placeholder="ChIJ…" />
              </Field>
              <Field label="Daily Google target" hint="Keeps growth natural. 5–8 ideal.">
                <input type="number" min="0" max="50" className={INPUT_CLS} value={form.dailyGoogleTarget} onChange={(e) => set('dailyGoogleTarget', e.target.value)} />
              </Field>
            </div>
            <GoogleBusinessConnect restaurantId={restaurantId} />
          </div>
        </SettingsSection>

        {/* Follow reward */}
        <SettingsSection
          icon={<IconGift className="h-4 w-4" />}
          title="Follow reward"
          description="Customers who follow you on Instagram get a one-time voucher — one per phone, redeemed at your Redeem screen."
        >
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Instagram handle" hint="Without the @">
                <input className={INPUT_CLS} value={form.instagramHandle} onChange={(e) => set('instagramHandle', e.target.value)} placeholder="yourcafe" />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-800">
              <input type="checkbox" checked={form.followRewardEnabled} onChange={(e) => set('followRewardEnabled', e.target.checked)} className="h-4 w-4 accent-primary-600" />
              Give a reward for following
            </label>
            {form.followRewardEnabled ? (
              <>
                <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
                  <Field label="The reward (70% of scratches)" hint="Pick a reward type — free item, discount, buy-1-get-1 — or write your own.">
                    <RewardBuilder
                      build={form.rewardBuild.main}
                      text={form.followRewardText}
                      menuItems={menuItems}
                      placeholder="Free cookie with your next chai"
                      onChange={(b, t) => setForm((f) => ({ ...f, rewardBuild: { ...f.rewardBuild, main: b }, followRewardText: t }))}
                    />
                  </Field>
                  <Field label="Valid for" hint="Days until it expires.">
                    <div className="flex items-center gap-2">
                      <input type="number" min="1" max="365" className={INPUT_CLS} value={form.followRewardExpiryDays} onChange={(e) => set('followRewardExpiryDays', e.target.value)} />
                      <span className="text-sm text-gray-500">days</span>
                    </div>
                  </Field>
                </div>
                <div className="rounded-xl bg-gray-50 p-3">
                  <p className="mb-1 text-sm font-semibold text-gray-800">Scratch-card surprises (optional)</p>
                  <p className="mb-3 text-xs text-gray-500">Add bigger prizes customers can win by scratching. Leave empty to always give the reward above.</p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Lucky scratch — 25% chance">
                      <RewardBuilder
                        build={form.rewardBuild.lucky}
                        text={form.scratchTiers.luckyText}
                        menuItems={menuItems}
                        placeholder="Free chai + cookie"
                        onChange={(b, t) => setForm((f) => ({ ...f, rewardBuild: { ...f.rewardBuild, lucky: b }, scratchTiers: { ...f.scratchTiers, luckyText: t } }))}
                      />
                    </Field>
                    <Field label="Jackpot — 5% chance">
                      <RewardBuilder
                        build={form.rewardBuild.jackpot}
                        text={form.scratchTiers.jackpotText}
                        menuItems={menuItems}
                        placeholder="Full meal on us!"
                        onChange={(b, t) => setForm((f) => ({ ...f, rewardBuild: { ...f.rewardBuild, jackpot: b }, scratchTiers: { ...f.scratchTiers, jackpotText: t } }))}
                      />
                    </Field>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </SettingsSection>

        {/* AI voice */}
        <SettingsSection
          icon={<IconVoice className="h-4 w-4" />}
          title="AI voice"
          description="How the AI writes your review replies, captions and invites. Shayar mode gets screenshotted."
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {AI_PERSONAS.map((p) => {
              const on = form.aiPersona === p.key;
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => set('aiPersona', p.key)}
                  className={`rounded-xl border-2 p-3 text-left transition active:scale-[0.97] ${on ? 'border-primary-500 bg-primary-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}
                >
                  <p className="text-sm font-semibold text-gray-900">{p.name}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-gray-500">{p.line}</p>
                </button>
              );
            })}
          </div>
        </SettingsSection>
      </div>

      {/* Sticky save bar — only when there are unsaved changes */}
      {dirty ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white/95 px-4 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.04)] backdrop-blur md:left-64">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm font-medium text-gray-700">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              You have unsaved changes
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => { setForm(JSON.parse(saved)); setMessage({ type: '', text: '' }); }}>Discard</Button>
              <Button onClick={handleSave} loading={saving}>Save changes</Button>
            </div>
          </div>
        </div>
      ) : null}
      </div>
    </MarketingPage>
  );
}
