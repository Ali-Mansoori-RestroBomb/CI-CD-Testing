import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Input from '../../components/ui/Input.jsx';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import { IconCreditCard } from '../../components/icons/index.jsx';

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

const defaultConfig = {
  onlinePaymentsEnabled: false,
  dineInPaymentMode: 'post_pay',
  codEnabled: true,
  activeGateway: null,
  razorpay: { keyId: '', keySecretSet: false },
  cashfree: { appId: '', secretKeySet: false },
  phonepe: { merchantId: '', saltKeySet: false, saltIndex: 1 },
  paytm: { mid: '', merchantKeySet: false },
};

export default function PaymentSettingsPage() {
  const restaurant = useRestaurant();
  const hasOnlinePayments = hasPlanFeature(restaurant, 'onlinePayments');

  const [config, setConfig] = useState(defaultConfig);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });

  // Local form state for credentials (only send when user types new secret)
  const [razorpayKeySecret, setRazorpayKeySecret] = useState('');
  const [cashfreeSecretKey, setCashfreeSecretKey] = useState('');
  const [phonepeSaltKey, setPhonepeSaltKey] = useState('');
  const [paytmMerchantKey, setPaytmMerchantKey] = useState('');

  useEffect(() => {
    if (!hasOnlinePayments) {
      setLoading(false);
      return;
    }
    axios
      .get('/restaurants/me/payment-config')
      .then(({ data }) => {
        setConfig(data);
      })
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
    }
    if (config.activeGateway === 'cashfree') {
      body.cashfree = { appId: config.cashfree?.appId ?? '' };
      if (cashfreeSecretKey) body.cashfree.secretKey = cashfreeSecretKey;
    }
    if (config.activeGateway === 'phonepe') {
      body.phonepe = {
        merchantId: config.phonepe?.merchantId ?? '',
        saltIndex: Number(config.phonepe?.saltIndex) || 1,
      };
      if (phonepeSaltKey) body.phonepe.saltKey = phonepeSaltKey;
    }
    if (config.activeGateway === 'paytm') {
      body.paytm = { mid: config.paytm?.mid ?? '' };
      if (paytmMerchantKey) body.paytm.merchantKey = paytmMerchantKey;
    }

    axios
      .patch('/restaurants/me/payment-config', body)
      .then(({ data }) => {
        setConfig(data);
        setRazorpayKeySecret('');
        setCashfreeSecretKey('');
        setPhonepeSaltKey('');
        setPaytmMerchantKey('');
        setMessage({ type: 'success', text: 'Payment settings saved.' });
      })
      .catch((err) => {
        const msg = err.response?.data?.error || err.message || 'Failed to save';
        setMessage({ type: 'error', text: msg });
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

  if (!hasOnlinePayments) {
    return (
      <div className="space-y-6 p-4 md:p-6">
        <PageHeader title="Payment settings" subtitle="Configure online payments and gateways." icon={<IconCreditCard />} />
        <Card className="max-w-xl">
          <p className="text-gray-600">
            Online payments are available on Growth and above. Upgrade your plan to enable payment gateways (Razorpay, Cashfree, PhonePe, Paytm) and accept payments from customers.
          </p>
          <a
            href="mailto:support@restrobomb.com"
            className="mt-4 inline-block rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700"
          >
            Contact us to upgrade
          </a>
        </Card>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-6 p-4 md:p-6">
        <PageHeader title="Payment settings" subtitle="Configure online payments and gateways." icon={<IconCreditCard />} />
        <Card className="max-w-xl">
          <p className="text-gray-500">Loading…</p>
        </Card>
      </div>
    );
  }

  const activeGateway = config.activeGateway || '';

  return (
    <div className="space-y-6 p-4 md:p-6">
      <PageHeader
        title="Payment settings"
        subtitle="Enable online payments, choose dine-in payment mode, and configure your payment gateway."
        icon={<IconCreditCard />}
      />
      <Card className="max-w-xl">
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
                placeholder={config.razorpay?.keySecretSet ? 'Leave blank to keep existing' : 'Enter key secret'}
                autoComplete="new-password"
              />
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
                placeholder={config.cashfree?.secretKeySet ? 'Leave blank to keep existing' : 'Enter secret key'}
                autoComplete="new-password"
              />
            </div>
          )}

          {activeGateway === 'phonepe' && (
            <div className="space-y-4 rounded-lg border border-gray-200 bg-gray-50/50 p-4">
              <h3 className="text-sm font-semibold text-gray-800">PhonePe</h3>
              <Input
                label="Merchant ID"
                value={config.phonepe?.merchantId ?? ''}
                onChange={(e) => updateGateway('phonepe', 'merchantId', e.target.value)}
                placeholder="Merchant ID"
              />
              <Input
                label="Salt key"
                type="password"
                value={phonepeSaltKey}
                onChange={(e) => setPhonepeSaltKey(e.target.value)}
                placeholder={config.phonepe?.saltKeySet ? 'Leave blank to keep existing' : 'Enter salt key'}
                autoComplete="new-password"
              />
              <Input
                label="Salt index"
                type="number"
                min={1}
                value={config.phonepe?.saltIndex ?? 1}
                onChange={(e) => updateGateway('phonepe', 'saltIndex', e.target.value)}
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
                placeholder={config.paytm?.merchantKeySet ? 'Leave blank to keep existing' : 'Enter merchant key'}
                autoComplete="new-password"
              />
            </div>
          )}

          <Button type="submit" disabled={saving} loading={saving}>
            {saving ? 'Saving…' : 'Save payment settings'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
