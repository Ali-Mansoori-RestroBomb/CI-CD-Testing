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
      dailyGoogleTarget: m.dailyGoogleTarget ?? 8,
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

      <Card title="Instagram & reward" className="mb-4">
        <div className="space-y-4">
          <Field label="Instagram handle" hint="Without the @">
            <input className={INPUT_CLS} value={form.instagramHandle} onChange={(e) => set('instagramHandle', e.target.value)} placeholder="yourcafe" />
          </Field>
          <label className="flex items-center gap-2 text-sm text-gray-800">
            <input type="checkbox" checked={form.followRewardEnabled} onChange={(e) => set('followRewardEnabled', e.target.checked)} />
            Give a reward for following
          </label>
          <Field label="Follow reward" hint="What the customer gets — keep it small and real.">
            <input className={INPUT_CLS} value={form.followRewardText} onChange={(e) => set('followRewardText', e.target.value)} placeholder="Free cookie with your next chai" />
          </Field>
        </div>
      </Card>

      <Button onClick={handleSave} loading={saving}>Save settings</Button>
    </div>
  );
}
