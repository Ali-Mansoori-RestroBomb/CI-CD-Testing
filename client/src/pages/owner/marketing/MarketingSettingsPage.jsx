import { useEffect, useState } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { patchMarketingSettings } from '../../../api/marketingKit.js';

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-gray-800">{label}</span>
      {hint ? <span className="block text-xs text-gray-400">{hint}</span> : null}
      <div className="mt-1">{children}</div>
    </label>
  );
}

const INPUT_CLS = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm';

const AI_PERSONAS = [
  { key: 'standard', name: 'Standard', line: 'Warm, professional replies' },
  { key: 'shayar', name: 'Shayar', line: 'Replies in rhyming Hindi couplets' },
  { key: 'filmy', name: 'Filmy', line: 'Bollywood-dialogue flavour' },
  { key: 'nawabi', name: 'Nawabi', line: 'Royal Lucknowi tehzeeb' },
  { key: 'tapori', name: 'Tapori', line: 'Bindaas Mumbai style' },
];

const MENU_THEMES = [
  {
    key: 'lively',
    name: 'Lively',
    line: 'Colourful, playful, full of energy — great for cafes & street food.',
    swatch: ['#FFF7EC', '#F97316', '#EC4899', '#14B8A6'],
  },
  {
    key: 'royal',
    name: 'Royal',
    line: 'Dark & gold, candle-lit elegance — great for fine dining & lounges.',
    swatch: ['#171310', '#E8B44C', '#F5EFE7', '#221B14'],
  },
  {
    key: 'fresh',
    name: 'Fresh',
    line: 'Airy botanical calm — great for health cafes, bakeries & tea rooms.',
    swatch: ['#F6FAF4', '#1E3A2F', '#5A7A62', '#FFFFFF'],
  },
];

export default function MarketingSettingsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;

  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });

  useEffect(() => {
    if (!restaurant) return;
    const m = restaurant.settings?.marketing || {};
    setForm({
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
    });
  }, [restaurant]);

  function set(key, value) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function handleSave() {
    setSaving(true);
    setMessage({ type: '', text: '' });
    try {
      await patchMarketingSettings(restaurantId, form);
      setMessage({ type: 'success', text: 'Saved.' });
    } catch (err) {
      setMessage({ type: 'error', text: err?.response?.data?.error || 'Could not save.' });
    } finally {
      setSaving(false);
    }
  }

  if (!form) return <p className="text-sm text-gray-400">Loading…</p>;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Marketing settings" description="Google, Instagram and reward configuration." />
      {message.text ? (
        <Alert variant={message.type === 'error' ? 'error' : 'success'} className="mb-4">{message.text}</Alert>
      ) : null}

      <Card title="Google" className="mb-4">
        <div className="space-y-4">
          <Field label="Google review link" hint="Customers land here to post their review (search Google for 'get my review link' or use the Place ID below).">
            <input className={INPUT_CLS} value={form.googleReviewUrl} onChange={(e) => set('googleReviewUrl', e.target.value)} placeholder="https://search.google.com/local/writereview?placeid=…" />
          </Field>
          <Field label="Google Place ID" hint="Used to pull your rating and recent reviews.">
            <input className={INPUT_CLS} value={form.googlePlaceId} onChange={(e) => set('googlePlaceId', e.target.value)} placeholder="ChIJ…" />
          </Field>
          <Field label="Daily Google target" hint="Max customers per day sent to post on Google — keeps growth natural. 5–8 is a good range.">
            <input type="number" min="0" max="50" className={INPUT_CLS} value={form.dailyGoogleTarget} onChange={(e) => set('dailyGoogleTarget', e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card title="Menu look" className="mb-4">
        <p className="mb-3 text-sm text-gray-500">How your QR menu appears to customers. Changes apply instantly.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {MENU_THEMES.map((t) => {
            const on = form.menuTheme === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => set('menuTheme', t.key)}
                className={`rounded-xl border-2 p-3 text-left transition duration-150 active:scale-[0.98] ${
                  on ? 'border-primary-500 bg-primary-50' : 'border-gray-200 bg-white hover:border-gray-300'
                }`}
              >
                <div className="mb-2 flex gap-1">
                  {t.swatch.map((c) => (
                    <span key={c} className="h-5 w-5 rounded-full ring-1 ring-black/10" style={{ background: c }} />
                  ))}
                </div>
                <p className="text-sm font-semibold text-gray-900">{t.name}</p>
                <p className="mt-0.5 text-xs text-gray-500">{t.line}</p>
              </button>
            );
          })}
        </div>
      </Card>

      <Card title="Brand colour" className="mb-4">
        <p className="mb-3 text-sm text-gray-500">
          Your menu takes your colour — buttons, highlights and headings follow it. Leave on default for the theme's own look.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => set('menuAccent', '')}
            className={`rounded-full border-2 px-4 py-2 text-xs font-semibold transition ${
              !form.menuAccent ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-gray-200 text-gray-600 hover:border-gray-300'
            }`}
          >
            Theme default
          </button>
          {['#E23744', '#1E88E5', '#6A1B9A', '#00897B', '#F4511E', '#C2185B', '#2E7D32', '#5D4037'].map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Use colour ${c}`}
              onClick={() => set('menuAccent', c)}
              className={`h-9 w-9 rounded-full ring-2 ring-offset-2 transition active:scale-90 ${
                form.menuAccent === c ? 'ring-gray-900' : 'ring-transparent hover:ring-gray-300'
              }`}
              style={{ background: c }}
            />
          ))}
          <label className="flex cursor-pointer items-center gap-2 rounded-full border-2 border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-600 hover:border-gray-300">
            <input
              type="color"
              value={form.menuAccent || '#F97316'}
              onChange={(e) => set('menuAccent', e.target.value.toUpperCase())}
              className="h-6 w-6 cursor-pointer appearance-none border-0 bg-transparent p-0"
            />
            Pick any
          </label>
        </div>
        {form.menuAccent ? (
          <p className="mt-2 text-xs text-gray-400">Using <span className="font-mono">{form.menuAccent}</span></p>
        ) : null}
      </Card>

      <Card title="Instagram follow reward" className="mb-4">
        <p className="mb-3 text-sm text-gray-500">
          Customers who follow you on Instagram get a one-time voucher — one per phone number. They redeem it at the counter via your Redeem screen.
        </p>
        <div className="space-y-4">
          <Field label="Instagram handle" hint="Without the @">
            <input className={INPUT_CLS} value={form.instagramHandle} onChange={(e) => set('instagramHandle', e.target.value)} placeholder="yourcafe" />
          </Field>
          <label className="flex items-center gap-2 text-sm text-gray-800">
            <input type="checkbox" checked={form.followRewardEnabled} onChange={(e) => set('followRewardEnabled', e.target.checked)} />
            Give a reward for following
          </label>
          {form.followRewardEnabled ? (
            <>
              <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
                <Field label="The reward (70% of scratches)" hint="What most customers win — keep it small and real.">
                  <input className={INPUT_CLS} value={form.followRewardText} onChange={(e) => set('followRewardText', e.target.value)} placeholder="Free cookie with your next chai" />
                </Field>
                <Field label="Valid for" hint="Days until it expires.">
                  <div className="flex items-center gap-2">
                    <input type="number" min="1" max="365" className={INPUT_CLS} value={form.followRewardExpiryDays} onChange={(e) => set('followRewardExpiryDays', e.target.value)} />
                    <span className="text-sm text-gray-500">days</span>
                  </div>
                </Field>
              </div>
              <div className="rounded-xl bg-gray-50 p-3">
                <p className="mb-2 text-sm font-semibold text-gray-800">Scratch-card surprises (optional)</p>
                <p className="mb-3 text-xs text-gray-500">Customers scratch to reveal their prize. Leave empty to always give the reward above.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Lucky scratch — 25% chance">
                    <input className={INPUT_CLS} value={form.scratchTiers.luckyText} onChange={(e) => setForm((f) => ({ ...f, scratchTiers: { ...f.scratchTiers, luckyText: e.target.value } }))} placeholder="Free chai + cookie" />
                  </Field>
                  <Field label="Jackpot — 5% chance">
                    <input className={INPUT_CLS} value={form.scratchTiers.jackpotText} onChange={(e) => setForm((f) => ({ ...f, scratchTiers: { ...f.scratchTiers, jackpotText: e.target.value } }))} placeholder="Full meal on us!" />
                  </Field>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </Card>

      <Card title="Your numbers" className="mb-4">
        <Field label="Average bill per visit (₹)" hint="Used to estimate the rupee value your marketing brings back, shown on Home.">
          <input type="number" min="0" max="100000" className={`${INPUT_CLS} max-w-[160px]`} value={form.avgSpendPerVisit} onChange={(e) => set('avgSpendPerVisit', e.target.value)} />
        </Field>
      </Card>

      <Card title="AI personality" className="mb-4">
        <p className="mb-3 text-sm text-gray-500">
          How the AI writes your Google review replies. Shayar mode gets screenshotted — people love a cafe that answers in couplets.
        </p>
        <div className="grid gap-2 sm:grid-cols-5">
          {AI_PERSONAS.map((p) => {
            const on = form.aiPersona === p.key;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => set('aiPersona', p.key)}
                className={`rounded-xl border-2 p-3 text-left transition active:scale-[0.97] ${
                  on ? 'border-primary-500 bg-primary-50' : 'border-gray-200 bg-white hover:border-gray-300'
                }`}
              >
                <p className="text-sm font-semibold text-gray-900">{p.name}</p>
                <p className="mt-0.5 text-[11px] leading-snug text-gray-500">{p.line}</p>
              </button>
            );
          })}
        </div>
      </Card>

      <Button onClick={handleSave} loading={saving}>Save settings</Button>
    </div>
  );
}
