import { useState, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import { PLAN_FEATURES, getPlanDisplayName } from '../../config/plans.js';

const FEATURE_KEYS = Object.keys(PLAN_FEATURES.starter).filter((k) => k !== 'tableLimit');
const FEATURE_LABELS = {
  mood: 'Mood engine',
  analytics: 'Analytics',
  digest: 'Weekly digest',
  delivery: 'Delivery',
  waitlist: 'Waitlist',
  groupOrder: 'Group order',
  push: 'Push notifications',
  invoice: 'Invoice PDF',
  csvImport: 'CSV import',
  onlinePayments: 'Online payments',
  roomService: 'Room service',
};

const SEGMENT_OPTIONS = [
  { value: '', label: '— Not set —' },
  { value: 'cafe', label: 'Cafe' },
  { value: 'restro', label: 'Restro' },
  { value: 'restro_hotel', label: 'Restro + Hotel' },
  { value: 'bar_restro', label: 'Bar + Restro' },
  { value: 'bar_restro_hotel', label: 'Bar + Restro + Hotel' },
  { value: 'other', label: 'Other' },
];

const INITIAL_FORM = {
  ownerName: '',
  ownerEmail: '',
  ownerPhone: '',
  restaurantName: '',
  slug: '',
  city: '',
  address: '',
  addressLine2: '',
  state: '',
  pincode: '',
  gstin: '',
  legalName: '',
  planTier: 'growth',
  billingInterval: 'monthly',
  trialDays: '',
  tableLimitOverride: '',
  segment: '',
};

function getDefaultFeatureChecks(tier) {
  const base = PLAN_FEATURES[tier] || PLAN_FEATURES.starter;
  const out = {};
  FEATURE_KEYS.forEach((k) => { out[k] = base[k] === true; });
  return out;
}

export default function CreateRestaurantPage() {
  const [form, setForm] = useState(INITIAL_FORM);
  const [featureChecks, setFeatureChecks] = useState(() => getDefaultFeatureChecks('growth'));
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const tierFeatures = useMemo(() => PLAN_FEATURES[form.planTier] || PLAN_FEATURES.starter, [form.planTier]);

  const handleTierChange = (tier) => {
    setForm((p) => ({ ...p, planTier: tier }));
    setFeatureChecks(getDefaultFeatureChecks(tier));
  };

  const handleFeatureToggle = (key) => {
    setFeatureChecks((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const buildFeatureOverrides = () => {
    const overrides = {};
    FEATURE_KEYS.forEach((key) => {
      const planDefault = tierFeatures[key] === true;
      if (featureChecks[key] !== planDefault) overrides[key] = featureChecks[key];
    });
    return Object.keys(overrides).length > 0 ? overrides : undefined;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    setResult(null);
    if (!form.ownerName || !form.ownerEmail || !form.ownerPhone || !form.restaurantName) {
      setError('Owner name, email, phone and restaurant name are required.');
      return;
    }
    setLoading(true);
    const restaurantPayload = {
      name: form.restaurantName,
      slug: form.slug?.trim() || undefined,
      city: form.city || undefined,
      address: form.address || undefined,
      addressLine2: form.addressLine2?.trim() || undefined,
      state: form.state?.trim() || undefined,
      pincode: form.pincode?.trim() || undefined,
      gstin: form.gstin?.trim() || undefined,
      legalName: form.legalName?.trim() || undefined,
      planTier: form.planTier,
      billingInterval: form.billingInterval,
      trialDays: form.trialDays !== '' ? Math.max(0, Number(form.trialDays) || 0) : undefined,
      tableLimitOverride: form.tableLimitOverride !== '' && Number(form.tableLimitOverride) > 0 ? Number(form.tableLimitOverride) : undefined,
      segment: form.segment || undefined,
      featureOverrides: buildFeatureOverrides(),
    };
    axios
      .post('/superadmin/restaurants', {
        owner: {
          name: form.ownerName,
          email: form.ownerEmail,
          phone: form.ownerPhone,
        },
        restaurant: restaurantPayload,
      })
      .then(({ data }) => {
        setResult(data);
        setForm(INITIAL_FORM);
        setFeatureChecks(getDefaultFeatureChecks(form.planTier));
      })
      .catch((err) => setError(err.response?.data?.error || 'Create failed'))
      .finally(() => setLoading(false));
  };

  return (
    <div className="mx-auto max-w-lg">
      <h1 className="mb-2 text-2xl font-semibold text-gray-900">Create restaurant</h1>
      <p className="mb-6 text-sm text-gray-500">Add a new restaurant and owner. A password will be generated and sent to the owner&apos;s email.</p>

      {error && (
        <Alert variant="error" className="mb-4">
          {error}
        </Alert>
      )}

      {result && (
        <div className="mb-4 space-y-2">
          <Alert variant="success">
            {result.message}
            <p className="mt-2 text-sm">
              Restaurant: {result.restaurant?.name} · Owner: {result.restaurant?.owner?.email}
            </p>
            {result.restaurant?.slug && (
              <p className="mt-1 text-sm text-gray-700">
                Ordering link: <strong>https://{result.restaurant.slug}.restrobomb.com</strong> (table QR codes will use this)
              </p>
            )}
            {result.emailSent === false && result.temporaryPassword && (
              <p className="mt-2 text-sm font-medium text-gray-800">
                Temporary password (share with owner): <code className="rounded bg-gray-100 px-1.5 py-0.5">{result.temporaryPassword}</code>
              </p>
            )}
          </Alert>
          {result.emailSent === false && !result.temporaryPassword && (
            <Alert variant="error">
              Credentials could not be sent by email. Please check SMTP configuration or contact the owner to set up access.
            </Alert>
          )}
        </div>
      )}

      <Card>
        <form onSubmit={handleSubmit} className="space-y-4">
          <h2 className="font-medium text-gray-900">Owner</h2>
          <input
            type="text"
            placeholder="Owner name *"
            value={form.ownerName}
            onChange={(e) => setForm((p) => ({ ...p, ownerName: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <input
            type="email"
            placeholder="Owner email *"
            value={form.ownerEmail}
            onChange={(e) => setForm((p) => ({ ...p, ownerEmail: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <input
            type="tel"
            placeholder="Owner phone *"
            value={form.ownerPhone}
            onChange={(e) => setForm((p) => ({ ...p, ownerPhone: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />

          <h2 className="pt-2 font-medium text-gray-900">Plan</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-gray-500">Plan tier</label>
              <select
                value={form.planTier}
                onChange={(e) => handleTierChange(e.target.value)}
                className="w-full rounded border border-gray-300 px-3 py-2"
              >
                {['starter', 'growth', 'pro', 'enterprise'].map((t) => (
                  <option key={t} value={t}>{getPlanDisplayName(t)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-gray-500">Billing</label>
              <select
                value={form.billingInterval}
                onChange={(e) => setForm((p) => ({ ...p, billingInterval: e.target.value }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              >
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs text-gray-500">Trial days (0 = no trial)</label>
            <input
              type="number"
              min={0}
              value={form.trialDays}
              onChange={(e) => setForm((p) => ({ ...p, trialDays: e.target.value }))}
              placeholder="0"
              className="w-full rounded border border-gray-300 px-3 py-2"
            />
          </div>

          <h3 className="text-sm font-medium text-gray-700">Features (uncheck to limit, check to grant)</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {FEATURE_KEYS.map((key) => (
              <label key={key} className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={featureChecks[key] === true}
                  onChange={() => handleFeatureToggle(key)}
                  className="rounded border-gray-300"
                />
                <span className="text-sm">{FEATURE_LABELS[key] || key}</span>
              </label>
            ))}
          </div>
          <div>
            <label className="mb-1 block text-xs text-gray-500">Table limit override (optional)</label>
            <input
              type="number"
              min={1}
              value={form.tableLimitOverride}
              onChange={(e) => setForm((p) => ({ ...p, tableLimitOverride: e.target.value }))}
              placeholder="Leave empty for plan default"
              className="w-full rounded border border-gray-300 px-3 py-2"
            />
          </div>

          <h2 className="pt-2 font-medium text-gray-900">Restaurant type</h2>
          <select
            value={form.segment}
            onChange={(e) => setForm((p) => ({ ...p, segment: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          >
            {SEGMENT_OPTIONS.map((opt) => (
              <option key={opt.value || 'none'} value={opt.value}>{opt.label}</option>
            ))}
          </select>

          <h2 className="pt-2 font-medium text-gray-900">Restaurant</h2>
          <input
            type="text"
            placeholder="Restaurant name *"
            value={form.restaurantName}
            onChange={(e) => setForm((p) => ({ ...p, restaurantName: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <div>
            <input
              type="text"
              placeholder="Subdomain / slug (optional, e.g. joes-pizza)"
              value={form.slug}
              onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value.replace(/\s/g, '-').toLowerCase() }))}
              className="w-full rounded border border-gray-300 px-3 py-2"
            />
            <p className="mt-1 text-xs text-gray-500">Customer ordering link: https://<strong>{form.slug || 'slug'}</strong>.restrobomb.com — leave empty to auto-generate from name</p>
          </div>
          <input
            type="text"
            placeholder="City"
            value={form.city}
            onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <input
            type="text"
            placeholder="Address"
            value={form.address}
            onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <input
            type="text"
            placeholder="Address line 2 (optional)"
            value={form.addressLine2}
            onChange={(e) => setForm((p) => ({ ...p, addressLine2: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              placeholder="State"
              value={form.state}
              onChange={(e) => setForm((p) => ({ ...p, state: e.target.value }))}
              className="w-full rounded border border-gray-300 px-3 py-2"
            />
            <input
              type="text"
              placeholder="Pincode"
              value={form.pincode}
              onChange={(e) => setForm((p) => ({ ...p, pincode: e.target.value }))}
              className="w-full rounded border border-gray-300 px-3 py-2"
            />
          </div>
          <input
            type="text"
            placeholder="GSTIN (optional)"
            value={form.gstin}
            onChange={(e) => setForm((p) => ({ ...p, gstin: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <input
            type="text"
            placeholder="Legal name (optional)"
            value={form.legalName}
            onChange={(e) => setForm((p) => ({ ...p, legalName: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <Button type="submit" disabled={loading}>
            {loading ? 'Creating…' : 'Create restaurant'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
