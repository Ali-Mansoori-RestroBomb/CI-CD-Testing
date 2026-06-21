import { useState } from 'react';

export default function UpiQrSettings({ restaurant = {}, onSave }) {
  const paymentConfig = restaurant.paymentConfig ?? {};
  const [upiId, setUpiId] = useState(paymentConfig.upiId ?? '');
  const [upiQrImageUrl, setUpiQrImageUrl] = useState(paymentConfig.upiQrImageUrl ?? '');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ paymentConfig: { upiId, upiQrImageUrl } });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <label
          htmlFor="upi-id-input"
          className="mb-1 block text-sm font-medium text-gray-700"
        >
          UPI ID
        </label>
        <input
          id="upi-id-input"
          type="text"
          value={upiId}
          placeholder="yourname@bank"
          onChange={(e) => setUpiId(e.target.value)}
          className="w-full max-w-sm rounded border border-gray-200 px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-orange-400"
        />
        <p className="mt-1 text-xs text-gray-500">
          Shown as a tap-to-pay link on customer receipts.
        </p>
      </div>

      <div>
        <label
          htmlFor="upi-qr-url-input"
          className="mb-1 block text-sm font-medium text-gray-700"
        >
          UPI QR image URL
        </label>
        <input
          id="upi-qr-url-input"
          type="url"
          value={upiQrImageUrl}
          placeholder="https://your-cdn.com/upi-qr.png"
          onChange={(e) => setUpiQrImageUrl(e.target.value)}
          className="w-full max-w-sm rounded border border-gray-200 px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-orange-400"
        />
        <p className="mt-1 text-xs text-gray-500">
          Paste a direct image URL. Shown on printed bills when &ldquo;Show UPI QR&rdquo; is enabled in the receipt designer.
        </p>
      </div>

      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        className="min-h-[44px] rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save'}
      </button>
    </div>
  );
}
