/**
 * BusinessPageSection — the public business page at <slug>.restrobomb.com:
 * contact details and Terms / Privacy / Refund & Cancellation / Delivery
 * policies. Payment gateways (Razorpay) review this page before approving a
 * store, so it must show who the business is, how to reach it and its policies.
 *
 * Every policy left blank shows standard wording on the page, filled from the
 * store's name, address and GSTIN (customer-pwa/src/pages/business/
 * policyTemplates.js). Self-PATCHes /restaurants/me { settings.businessPage }.
 *
 * Props: { restaurant, refetch, notify }
 */
import { useEffect, useState } from 'react';
import axios from '../../../../api/axiosInstance.js';
import Button from '../../../../components/ui/Button.jsx';

const POLICIES = [
  { key: 'terms', label: 'Terms & Conditions' },
  { key: 'privacy', label: 'Privacy Policy' },
  { key: 'refund', label: 'Refund & Cancellation Policy' },
  { key: 'delivery', label: 'Delivery & Shipping Policy' },
];

const EMPTY = { contactPhone: '', contactEmail: '', terms: '', privacy: '', refund: '', delivery: '' };

/** Public page URL for this store (dev: the local customer app). */
export function businessPageUrl(slug) {
  if (!slug) return null;
  if (import.meta.env.DEV) return `http://localhost:5174/b/${slug}`;
  const h = (typeof window !== 'undefined' && window.location?.hostname) || '';
  const parts = h.split('.');
  const root = parts.length >= 2 && !/^[0-9.]+$/.test(h) ? parts.slice(-2).join('.') : 'restrobomb.com';
  return `https://${slug}.${root}`;
}

export default function BusinessPageSection({ restaurant, refetch, notify }) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm({ ...EMPTY, ...(restaurant?.settings?.businessPage || {}) });
  }, [restaurant]);

  const url = businessPageUrl(restaurant?.slug);
  const policyUrl = (key) => (restaurant?.slug ? (import.meta.env.DEV ? `${url}/${key}` : `${url}/b/${restaurant.slug}/${key}`) : null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save() {
    setSaving(true);
    try {
      await axios.patch('/restaurants/me', { settings: { businessPage: form } });
      notify?.('success', 'Business page saved.');
      refetch?.();
    } catch (err) {
      notify?.('error', err?.response?.data?.error || 'Could not save the business page');
    } finally {
      setSaving(false);
    }
  }

  const missing = [
    !restaurant?.address && 'address',
    !restaurant?.gstin && 'GSTIN',
    !form.contactEmail && 'contact email',
  ].filter(Boolean);

  return (
    <div className="space-y-5">
      <div className="text-sm text-slate-600">
        <p>
          Your public business page shows your contact details, menu and prices, and your policies.
          Give this link to Razorpay (or any payment gateway) when they ask for your website.
        </p>
        {url ? (
          <a href={url} target="_blank" rel="noreferrer" className="mt-2 inline-block font-mono text-sm font-medium text-orange-600 hover:underline">
            {url.replace(/^https?:\/\//, '')}
          </a>
        ) : (
          <p className="mt-2 text-amber-700">Set your link (web address) above first.</p>
        )}
        {missing.length > 0 && (
          <p className="mt-2 text-amber-700">
            Payment gateways usually check for these, and your page does not show them yet: {missing.join(', ')}.
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-slate-800">Contact phone</span>
          <input
            type="tel" value={form.contactPhone} onChange={set('contactPhone')} maxLength={20}
            placeholder={restaurant?.owner?.phone || 'Phone number'}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
          />
          <span className="mt-1 block text-xs text-slate-500">Leave blank to show the phone already printed on your bills.</span>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-slate-800">Contact email</span>
          <input
            type="email" value={form.contactEmail} onChange={set('contactEmail')} maxLength={120}
            placeholder="hello@yourrestaurant.com"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
          />
          <span className="mt-1 block text-xs text-slate-500">Shown publicly. Your login email is never shown.</span>
        </label>
      </div>

      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          Each policy below is optional. Leave it blank to use our standard wording, filled with your
          restaurant’s name, address and GSTIN. Write your own to replace it. Start a line with
          <span className="font-mono"> ## </span> to make it a heading.
        </p>
        {POLICIES.map((p) => (
          <label key={p.key} className="block text-sm">
            <span className="mb-1 flex items-center justify-between gap-3">
              <span className="font-medium text-slate-800">{p.label}</span>
              {policyUrl(p.key) && (
                <a href={policyUrl(p.key)} target="_blank" rel="noreferrer" className="text-xs text-orange-600 hover:underline">
                  See current page
                </a>
              )}
            </span>
            <textarea
              rows={form[p.key] ? 8 : 2} value={form[p.key]} onChange={set(p.key)} maxLength={20000}
              placeholder="Using the standard wording"
              aria-label={p.label}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
            />
          </label>
        ))}
      </div>

      <Button onClick={save} disabled={saving}>{saving ? 'Saving...' : 'Save business page'}</Button>
    </div>
  );
}
