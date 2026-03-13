import { useState, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import {
  PLAN_FEATURES,
  getPlanDisplayName,
  SEGMENT_PLAN_TEMPLATES,
  FEATURE_LABELS,
  FEATURE_DESCRIPTIONS,
  FEATURE_KEYS_ORDERING,
  FEATURE_KEYS_CAFE,
  FEATURE_KEYS_RESTAURANT,
  FEATURE_KEYS_AI,
  FEATURE_KEYS_ANALYTICS,
  FEATURE_KEYS_POS_INVENTORY,
} from '../../config/plans.js';
import PlanPriceBreakdown from '../../components/superadmin/PlanPriceBreakdown.jsx';

const ALL_FEATURE_KEYS = Object.keys(PLAN_FEATURES.starter).filter((k) => k !== 'tableLimit');

const SEGMENT_OPTIONS = [
  { value: '', label: '— Not set —' },
  { value: 'cafe', label: 'Cafe' },
  { value: 'cloud_kitchen', label: 'Cloud Kitchen' },
  { value: 'restro', label: 'Restaurant' },
  { value: 'restro_hotel', label: 'Restro + Hotel' },
  { value: 'bar_restro', label: 'Bar + Restro' },
  { value: 'bar_restro_hotel', label: 'Bar + Restro + Hotel' },
  { value: 'other', label: 'Other' },
];

const CAFE_TEMPLATE_KEYS = ['cafe_starter', 'cafe_growth'];
const CLOUD_TEMPLATE_KEYS = ['cloud_starter', 'cloud_growth', 'cloud_pro'];
const RESTAURANT_TEMPLATE_KEYS = ['restaurant_starter', 'restaurant_growth', 'restaurant_pro'];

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
  planTier: 'starter',
  planTemplateKey: '',
  billingInterval: 'monthly',
  trialDays: '',
  tableLimitOverride: '',
  segment: '',
  customLabel: '',
  customMonthlyPrice: '',
  planNotes: '',
};

function getDefaultFeatureChecks(tier, overrides = {}) {
  const base = PLAN_FEATURES[tier] || PLAN_FEATURES.starter;
  const out = {};
  ALL_FEATURE_KEYS.forEach((k) => {
    out[k] = overrides[k] === true || (overrides[k] !== false && base[k] === true);
  });
  return out;
}

function getTemplatesForSegment(segment) {
  if (segment === 'cafe') return [...CAFE_TEMPLATE_KEYS, 'custom'];
  if (segment === 'cloud_kitchen') return [...CLOUD_TEMPLATE_KEYS, 'custom'];
  if (segment === 'restro' || segment === 'restro_hotel' || segment === 'bar_restro' || segment === 'bar_restro_hotel') {
    return [...RESTAURANT_TEMPLATE_KEYS, 'custom'];
  }
  return [...CAFE_TEMPLATE_KEYS, ...CLOUD_TEMPLATE_KEYS, ...RESTAURANT_TEMPLATE_KEYS, 'custom'];
}

export default function CreateRestaurantPage() {
  const [form, setForm] = useState(INITIAL_FORM);
  const [featureChecks, setFeatureChecks] = useState(() => getDefaultFeatureChecks('starter'));
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const templateKeys = useMemo(() => getTemplatesForSegment(form.segment), [form.segment]);
  const tierFeatures = useMemo(() => PLAN_FEATURES[form.planTier] || PLAN_FEATURES.starter, [form.planTier]);

  const applyTemplate = (templateKey) => {
    if (!templateKey) return;
    const template = SEGMENT_PLAN_TEMPLATES[templateKey];
    if (template) {
      const overrides = template.featureOverrides || {};
      const checks = getDefaultFeatureChecks(template.tier, overrides);
      setForm((p) => ({
        ...p,
        planTier: template.tier,
        planTemplateKey: templateKey,
        customLabel: template.tier === 'custom' ? template.label : p.customLabel,
        customMonthlyPrice: template.tier === 'custom' && template.monthlyPrice ? String(template.monthlyPrice) : p.customMonthlyPrice,
      }));
      setFeatureChecks(checks);
    } else if (templateKey === 'custom') {
      setForm((p) => ({ ...p, planTier: 'custom', planTemplateKey: 'custom' }));
      setFeatureChecks(getDefaultFeatureChecks('custom'));
    }
  };

  const handleTierChange = (tier) => {
    setForm((p) => ({ ...p, planTier: tier, planTemplateKey: '' }));
    setFeatureChecks(getDefaultFeatureChecks(tier));
  };

  const handleFeatureToggle = (key) => {
    setFeatureChecks((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const buildFeatureOverrides = () => {
    const overrides = {};
    ALL_FEATURE_KEYS.forEach((key) => {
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
      planTemplateKey: form.planTemplateKey && form.planTemplateKey !== 'custom' ? form.planTemplateKey : undefined,
      billingInterval: form.billingInterval,
      trialDays: form.trialDays !== '' ? Math.max(0, Number(form.trialDays) || 0) : undefined,
      tableLimitOverride: form.tableLimitOverride !== '' && Number(form.tableLimitOverride) > 0 ? Number(form.tableLimitOverride) : undefined,
      segment: form.segment || undefined,
      featureOverrides: buildFeatureOverrides(),
      customLabel: form.planTier === 'custom' && form.customLabel?.trim() ? form.customLabel.trim() : undefined,
      customMonthlyPrice: form.planTier === 'custom' && form.customMonthlyPrice !== '' ? Number(form.customMonthlyPrice) : undefined,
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
        setFeatureChecks(getDefaultFeatureChecks('starter'));
      })
      .catch((err) => setError(err.response?.data?.error || 'Create failed'))
      .finally(() => setLoading(false));
  };

  const renderFeatureGroup = (title, keys) => (
    <div key={title}>
      <h4 className="mb-2 text-sm font-medium text-gray-700">{title}</h4>
      <div className="grid gap-2 sm:grid-cols-2">
        {keys.filter((k) => ALL_FEATURE_KEYS.includes(k)).map((key) => (
          <label key={key} className="flex cursor-pointer items-center gap-2" title={FEATURE_DESCRIPTIONS[key]}>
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
    </div>
  );

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-2 text-2xl font-semibold text-gray-900">Create restaurant</h1>
      <p className="mb-6 text-sm text-gray-500">Add a new restaurant and owner. A password will be generated and sent to the owner&apos;s email.</p>

      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      {result && (
        <div className="mb-4 space-y-2">
          <Alert variant="success">
            {result.message}
            <p className="mt-2 text-sm">
              Restaurant: {result.restaurant?.name} · Owner: {result.restaurant?.owner?.email}
            </p>
            {result.restaurant?.slug && (
              <p className="mt-1 text-sm text-gray-700">
                Ordering link: <strong>https://{result.restaurant.slug}.restrobomb.com</strong>
              </p>
            )}
            {result.emailSent === false && result.temporaryPassword && (
              <p className="mt-2 text-sm font-medium text-gray-800">
                Temporary password: <code className="rounded bg-gray-100 px-1.5 py-0.5">{result.temporaryPassword}</code>
              </p>
            )}
          </Alert>
        </div>
      )}

      <Card>
        <form onSubmit={handleSubmit} className="space-y-6">
          <h2 className="font-medium text-gray-900">Owner</h2>
          <div className="grid gap-3 sm:grid-cols-3">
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
          </div>

          <h2 className="font-medium text-gray-900">Restaurant type (segment)</h2>
          <select
            value={form.segment}
            onChange={(e) => {
              setForm((p) => ({ ...p, segment: e.target.value, planTemplateKey: '' }));
              setFeatureChecks(getDefaultFeatureChecks('starter'));
            }}
            className="w-full rounded border border-gray-300 px-3 py-2"
          >
            {SEGMENT_OPTIONS.map((opt) => (
              <option key={opt.value || 'none'} value={opt.value}>{opt.label}</option>
            ))}
          </select>

          <h2 className="font-medium text-gray-900">Plan template</h2>
          <p className="mb-3 text-sm text-gray-500">Select a preset or Custom to pick features manually.</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {templateKeys.map((key) => {
              const t = key === 'custom' ? { label: 'Custom', monthlyPrice: null, yearlyPrice: null } : SEGMENT_PLAN_TEMPLATES[key];
              if (!t) return null;
              const isSelected = form.planTemplateKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyTemplate(key)}
                  className={`rounded-xl border-2 p-4 text-left transition ${
                    isSelected ? 'border-primary-600 bg-primary-50' : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <p className="font-semibold text-gray-900">{t.label}</p>
                  {t.monthlyPrice != null && (
                    <p className="mt-1 text-sm text-gray-600">₹{t.monthlyPrice}/mo · ₹{t.yearlyPrice}/yr</p>
                  )}
                  {key === 'custom' && <p className="mt-1 text-xs text-gray-500">Pick & choose features</p>}
                </button>
              );
            })}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-gray-500">Plan tier (or from template)</label>
              <select
                value={form.planTier}
                onChange={(e) => handleTierChange(e.target.value)}
                className="w-full rounded border border-gray-300 px-3 py-2"
              >
                {['starter', 'growth', 'pro', 'enterprise', 'custom'].map((t) => (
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

          <PlanPriceBreakdown
            featureChecks={featureChecks}
            planTemplateKey={form.planTemplateKey}
            planTier={form.planTier}
          />

          <h3 className="text-sm font-medium text-gray-700">Features — fine-tune below</h3>
          {renderFeatureGroup('Ordering & service', FEATURE_KEYS_ORDERING)}
          {renderFeatureGroup('Cafe intelligence', FEATURE_KEYS_CAFE)}
          {renderFeatureGroup('Restaurant intelligence', FEATURE_KEYS_RESTAURANT)}
          {renderFeatureGroup('AI features (requires AI budget)', FEATURE_KEYS_AI)}
          {renderFeatureGroup('Analytics & tools', FEATURE_KEYS_ANALYTICS)}
          {renderFeatureGroup('POS & Inventory', FEATURE_KEYS_POS_INVENTORY)}

          {form.planTier === 'custom' && (
            <>
              <h3 className="text-sm font-medium text-gray-700">Custom plan details</h3>
              <input
                type="text"
                placeholder="Custom plan label (e.g. Special Cafe Deal)"
                value={form.customLabel}
                onChange={(e) => setForm((p) => ({ ...p, customLabel: e.target.value }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              />
              <input
                type="number"
                min={0}
                placeholder="Monthly price (₹) for billing records"
                value={form.customMonthlyPrice}
                onChange={(e) => setForm((p) => ({ ...p, customMonthlyPrice: e.target.value }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              />
              <input
                type="text"
                placeholder="Notes (e.g. 3-month deal, includes training)"
                value={form.planNotes}
                onChange={(e) => setForm((p) => ({ ...p, planNotes: e.target.value }))}
                className="w-full rounded border border-gray-300 px-3 py-2"
              />
            </>
          )}

          <div>
            <label className="mb-1 block text-xs text-gray-500">Table / spot limit override (optional)</label>
            <input
              type="number"
              min={1}
              value={form.tableLimitOverride}
              onChange={(e) => setForm((p) => ({ ...p, tableLimitOverride: e.target.value }))}
              placeholder="Leave empty for plan default"
              className="w-full rounded border border-gray-300 px-3 py-2"
            />
          </div>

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
              placeholder="Subdomain / slug (optional)"
              value={form.slug}
              onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value.replace(/\s/g, '-').toLowerCase() }))}
              className="w-full rounded border border-gray-300 px-3 py-2"
            />
            <p className="mt-1 text-xs text-gray-500">Leave empty to auto-generate from name</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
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
          </div>
          <input
            type="text"
            placeholder="Address line 2"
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
            placeholder="GSTIN"
            value={form.gstin}
            onChange={(e) => setForm((p) => ({ ...p, gstin: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <input
            type="text"
            placeholder="Legal name"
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
