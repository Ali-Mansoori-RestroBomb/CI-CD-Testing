/**
 * PaymentSection — extracted from PaymentSettingsPage.jsx.
 *
 * Plan gate: shows upgrade notice if `onlinePayments` plan feature is absent.
 * Loads config from GET /restaurants/me/payment-config on mount.
 * Saves via PATCH /restaurants/me/payment-config (self-patches; does NOT use `save` prop).
 *
 * Props: { restaurant, refetch, notify }
 *   notify(type, msg) — 'success' | 'error'
 */
import { useState, useEffect } from 'react';
import axios from '../../../../api/axiosInstance.js';
import Card from '../../../../components/ui/Card.jsx';
import Button from '../../../../components/ui/Button.jsx';
import Input from '../../../../components/ui/Input.jsx';
import Alert from '../../../../components/ui/Alert.jsx';
import { hasPlanFeature } from '../../../../config/plans.js';

const DINE_IN_OPTIONS = [
  { value: 'post_pay', label: 'Post-pay (pay after meal)' },
  { value: 'pre_pay', label: 'Pre-pay (pay with order)' },
  { value: 'both', label: 'Both' },
];

const GATEWAY_OPTIONS = [
  { value: '', label: 'None' },
  { value: 'razorpay', label: 'Razorpay' },
  { value: 'cashfree', label: 'Cashfree' },
  { value: 'phonepe', label: 'PhonePe' },
  { value: 'paytm', label: 'Paytm' },
];

/**
 * The URL Razorpay must call. Derived from the build-time API base (VITE_API_BASE_URL),
 * NOT the live axios baseURL: on the offline hub that is the LAN origin, which Razorpay
 * cannot reach.
 */
export function razorpayWebhookUrl(apiBase, restaurantId) {
  const base = String(apiBase || '').replace(/\/+$/, '');
  return `${base}/webhooks/razorpay/${restaurantId || ''}`;
}

const defaultConfig = {
  onlinePaymentsEnabled: false,
  dineInPaymentMode: 'post_pay',
  codEnabled: true,
  activeGateway: null,
  razorpay: { keyId: '', keySecretSet: false, webhookSecretSet: false },
  cashfree: { appId: '', secretKeySet: false },
  phonepe: { clientId: '', clientVersion: '', clientSecretSet: false },
  paytm: { mid: '', merchantKeySet: false },
};

/** Build the PhonePe v2 payload for the payment-config PATCH. Secret only when re-entered. */
export function buildPhonepeBody(cfg, secretInput) {
  const body = { clientId: cfg?.clientId ?? '', clientVersion: String(cfg?.clientVersion || '1') };
  if (secretInput) body.clientSecret = secretInput;
  return body;
}

export default function PaymentSection({ restaurant, refetch, notify }) {
  const hasOnlinePayments = hasPlanFeature(restaurant, 'onlinePayments');

  const [config, setConfig] = useState(defaultConfig);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });

  // Local form state for credentials (only send when user types new secret)
  const [razorpayKeySecret, setRazorpayKeySecret] = useState('');
  const [razorpayWebhookSecret, setRazorpayWebhookSecret] = useState('');
  const [urlCopied, setUrlCopied] = useState(false);
  const [cashfreeSecretKey, setCashfreeSecretKey] = useState('');
  const [phonepeClientSecret, setPhonepeClientSecret] = useState('');
  const [paytmMerchantKey, setPaytmMerchantKey] = useState('');

  useEffect(() => {
    if (!hasOnlinePayments) {
      setLoading(false);
      return;
    }
    axios
      .get('/restaurants/me/payment-config')
      .then(({ data }) => setConfig(data || defaultConfig))
      .catch(() => setMessage({ type: 'error', text: 'Failed to load payment settings.' }))
      .finally(() => setLoading(false));
  }, [hasOnlinePayments]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!hasOnlinePayments) return;
    setMessage({ type: '', text: '' });
    setSaving(true);

    const body = {
      onlinePaymentsEnabled: config.onlinePaymentsEnabled,
      dineInPaymentMode: config.dineInPaymentMode,
      codEnabled: config.codEnabled,
      activeGateway: config.activeGateway || null,
    };

    if (config.activeGateway === 'razorpay') {
      body.razorpay = { keyId: config.razorpay?.keyId ?? '' };
      if (razorpayKeySecret) body.razorpay.keySecret = razorpayKeySecret;
      if (razorpayWebhookSecret) body.razorpay.webhookSecret = razorpayWebhookSecret;
    }
    if (config.activeGateway === 'cashfree') {
      body.cashfree = { appId: config.cashfree?.appId ?? '' };
      if (cashfreeSecretKey) body.cashfree.secretKey = cashfreeSecretKey;
    }
    if (config.activeGateway === 'phonepe') {
      body.phonepe = buildPhonepeBody(config.phonepe, phonepeClientSecret);
    }
    if (config.activeGateway === 'paytm') {
      body.paytm = { mid: config.paytm?.mid ?? '' };
      if (paytmMerchantKey) body.paytm.merchantKey = paytmMerchantKey;
    }

    axios
      .patch('/restaurants/me/payment-config', body)
      .then(({ data }) => {
        setConfig(data || defaultConfig);
        setRazorpayKeySecret('');
        setRazorpayWebhookSecret('');
        setCashfreeSecretKey('');
        setPhonepeClientSecret('');
        setPaytmMerchantKey('');
        notify('success', 'Payment settings saved.');
        refetch();
      })
      .catch((err) => {
        const msg = err.response?.data?.error || err.message || 'Failed to save';
        notify('error', msg);
      })
      .finally(() => setSaving(false));
  };

  const update = (key, value) => {
    setConfig((c) => ({ ...c, [key]: value }));
  };

  const updateGateway = (gateway, key, value) => {
    setConfig((c) => ({
      ...c,
      [gateway]: { ...(c[gateway] || {}), [key]: value },
    }));
  };

  // ── Plan gate ────────────────────────────────────────────────────────────────
  if (!hasOnlinePayments) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-600">
          Online payments are available on Growth and above. Upgrade your plan to enable payment
          gateways (Razorpay, Cashfree, PhonePe, Paytm) and accept payments from customers.
        </p>
        <a
          href="mailto:support@restrobomb.com"
          className="inline-block rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
        >
          Contact us to upgrade
        </a>
      </div>
    );
  }

  // ── Loading ──────────────────────────────────────────────────────────────────
  if (loading) {
    return <p className="text-sm text-gray-500">Loading…</p>;
  }

  const activeGateway = config.activeGateway || '';
  const webhookUrl = razorpayWebhookUrl(
    import.meta.env.VITE_API_BASE_URL || axios.defaults?.baseURL,
    restaurant?._id || restaurant?.id,
  );
  const copyWebhookUrl = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setUrlCopied(true);
      setTimeout(() => setUrlCopied(false), 2000);
    } catch (_) {
      notify('error', 'Could not copy. Select the URL and copy it manually.');
    }
  };

  // ── Form ─────────────────────────────────────────────────────────────────────
  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {message.text && (
        <Alert variant={message.type === 'error' ? 'error' : 'success'}>
          <span className="flex items-center justify-between gap-2">
            {message.text}
            <button
              type="button"
              onClick={() => setMessage({ type: '', text: '' })}
              className="shrink-0 font-medium underline focus:outline-none"
            >
              Dismiss
            </button>
          </span>
        </Alert>
      )}

      <div className="flex items-center justify-between">
        <label htmlFor="online-payments" className="text-sm font-medium text-gray-700">
          Enable online payments
        </label>
        <input
          id="online-payments"
          type="checkbox"
          checked={config.onlinePaymentsEnabled}
          onChange={(e) => update('onlinePaymentsEnabled', e.target.checked)}
          className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
        />
      </div>

      <div>
        <label className="mb-2 block text-sm font-medium text-gray-700">Dine-in payment</label>
        <select
          value={config.dineInPaymentMode}
          onChange={(e) => update('dineInPaymentMode', e.target.value)}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
        >
          {DINE_IN_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center justify-between">
        <label htmlFor="cod" className="text-sm font-medium text-gray-700">
          Allow cash on delivery
        </label>
        <input
          id="cod"
          type="checkbox"
          checked={config.codEnabled}
          onChange={(e) => update('codEnabled', e.target.checked)}
          className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
        />
      </div>

      <div>
        <label className="mb-2 block text-sm font-medium text-gray-700">Payment gateway</label>
        <select
          value={activeGateway}
          onChange={(e) => update('activeGateway', e.target.value || null)}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
        >
          {GATEWAY_OPTIONS.map((o) => (
            <option key={o.value || 'none'} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      {activeGateway === 'razorpay' && (
        <div className="space-y-4 rounded-lg border border-gray-200 bg-gray-50/50 p-4">
          <h3 className="text-sm font-semibold text-gray-800">Razorpay</h3>
          <Input
            label="Key ID"
            value={config.razorpay?.keyId ?? ''}
            onChange={(e) => updateGateway('razorpay', 'keyId', e.target.value)}
            placeholder="rzp_live_xxx"
          />
          <Input
            label="Key secret"
            type="password"
            value={razorpayKeySecret}
            onChange={(e) => setRazorpayKeySecret(e.target.value)}
            placeholder={
              config.razorpay?.keySecretSet ? 'Leave blank to keep existing' : 'Enter key secret'
            }
            autoComplete="new-password"
          />
          <Input
            id="razorpay-webhook-secret"
            label="Webhook secret"
            type="password"
            value={razorpayWebhookSecret}
            onChange={(e) => setRazorpayWebhookSecret(e.target.value)}
            placeholder={
              config.razorpay?.webhookSecretSet ? 'Leave blank to keep existing' : 'Enter webhook secret'
            }
            autoComplete="new-password"
          />
          <div>
            <label htmlFor="razorpay-webhook-url" className="mb-1 block text-sm font-medium text-gray-700">
              Webhook URL
            </label>
            <div className="flex gap-2">
              <input
                id="razorpay-webhook-url"
                readOnly
                value={webhookUrl}
                onFocus={(e) => e.target.select()}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono text-xs text-gray-700 shadow-sm"
              />
              <Button type="button" variant="secondary" onClick={copyWebhookUrl}>
                {urlCopied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <p className="mt-2 text-xs text-gray-600">
              In Razorpay Dashboard &rarr; Settings &rarr; Webhooks &rarr; Add new webhook: paste this URL,
              enter the same secret, tick payment.captured and order.paid.
            </p>
          </div>
        </div>
      )}

      {activeGateway === 'cashfree' && (
        <div className="space-y-4 rounded-lg border border-gray-200 bg-gray-50/50 p-4">
          <h3 className="text-sm font-semibold text-gray-800">Cashfree</h3>
          <Input
            label="App ID"
            value={config.cashfree?.appId ?? ''}
            onChange={(e) => updateGateway('cashfree', 'appId', e.target.value)}
            placeholder="App ID"
          />
          <Input
            label="Secret key"
            type="password"
            value={cashfreeSecretKey}
            onChange={(e) => setCashfreeSecretKey(e.target.value)}
            placeholder={
              config.cashfree?.secretKeySet
                ? 'Leave blank to keep existing'
                : 'Enter secret key'
            }
            autoComplete="new-password"
          />
        </div>
      )}

      {activeGateway === 'phonepe' && (
        <div className="space-y-4 rounded-lg border border-gray-200 bg-gray-50/50 p-4">
          <h3 className="text-sm font-semibold text-gray-800">PhonePe (Standard Checkout v2)</h3>
          <Input
            label="Client ID"
            value={config.phonepe?.clientId ?? ''}
            onChange={(e) => updateGateway('phonepe', 'clientId', e.target.value)}
            placeholder="Client ID"
          />
          <Input
            label="Client secret"
            type="password"
            value={phonepeClientSecret}
            onChange={(e) => setPhonepeClientSecret(e.target.value)}
            placeholder={
              config.phonepe?.clientSecretSet ? 'Secret saved — enter to replace' : 'Enter client secret'
            }
            autoComplete="new-password"
          />
          <Input
            label="Client version"
            value={config.phonepe?.clientVersion ?? ''}
            onChange={(e) => updateGateway('phonepe', 'clientVersion', e.target.value)}
            placeholder="1"
          />
        </div>
      )}

      {activeGateway === 'paytm' && (
        <div className="space-y-4 rounded-lg border border-gray-200 bg-gray-50/50 p-4">
          <h3 className="text-sm font-semibold text-gray-800">Paytm</h3>
          <Input
            label="MID"
            value={config.paytm?.mid ?? ''}
            onChange={(e) => updateGateway('paytm', 'mid', e.target.value)}
            placeholder="Merchant ID"
          />
          <Input
            label="Merchant key"
            type="password"
            value={paytmMerchantKey}
            onChange={(e) => setPaytmMerchantKey(e.target.value)}
            placeholder={
              config.paytm?.merchantKeySet
                ? 'Leave blank to keep existing'
                : 'Enter merchant key'
            }
            autoComplete="new-password"
          />
        </div>
      )}

      <Button type="submit" disabled={saving} loading={saving}>
        {saving ? 'Saving…' : 'Save payment settings'}
      </Button>
    </form>
  );
}
