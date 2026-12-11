import { useRef, useState } from 'react';
import axios from '../../api/axiosInstance.js';

/**
 * UPI ID + the store's own QR image (#23).
 *
 * The QR used to be a URL box, which meant hosting the image somewhere public
 * first — reported as a real blocker during Sip & Kush and Bennepodi setup, since
 * nobody running a cafe has a CDN. It is now a direct upload.
 *
 * Worth being precise about what each field does, because the old copy claimed the
 * image appeared on printed bills and it never did:
 *   upiId          — the PRINTED bill builds its own scannable QR from this, with
 *                    the amount encoded. This is what most stores actually need.
 *   upiQrImageUrl  — the store's own QR picture, shown ON SCREEN at settle so a
 *                    customer can scan the till display.
 */
export default function UpiQrSettings({ restaurant = {}, onSave }) {
  const paymentConfig = restaurant.paymentConfig ?? {};
  const [upiId, setUpiId] = useState(paymentConfig.upiId ?? '');
  const [qrUrl, setQrUrl] = useState(paymentConfig.upiQrImageUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  const handleSave = async () => {
    setSaving(true);
    try {
      // The QR image is stored by its own endpoint at upload time; only the id
      // needs saving here.
      await onSave({ paymentConfig: { upiId } });
    } finally {
      setSaving(false);
    }
  };

  const pickFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setUploading(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(new Error('Could not read that file'));
        fr.readAsDataURL(file);
      });
      const { data } = await axios.put('/restaurants/me/upi-qr', { dataUrl });
      setQrUrl(data.upiQrImageUrl || '');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Upload failed');
    } finally {
      setUploading(false);
      // Reset so re-picking the same file still fires onChange.
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removeQr = async () => {
    setUploading(true);
    setError('');
    try {
      await axios.put('/restaurants/me/upi-qr', { dataUrl: null });
      setQrUrl('');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not remove the QR');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="upi-id-input" className="mb-1 block text-sm font-medium text-gray-700">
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
          The printed bill builds its own scannable QR from this, with the bill
          amount already filled in. Most stores need nothing else.
        </p>
      </div>

      <div>
        <span className="mb-1 block text-sm font-medium text-gray-700">Your own QR image</span>
        <div className="flex flex-wrap items-start gap-3">
          <div
            className="flex h-24 w-24 shrink-0 items-center justify-center rounded-lg border border-dashed border-gray-300 bg-white p-1"
            aria-label="UPI QR preview"
          >
            {qrUrl
              ? <img src={qrUrl} alt="UPI QR" className="max-h-full max-w-full" />
              : <span className="text-[10px] text-gray-400">No QR</span>}
          </div>

          <div className="flex-1 space-y-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={pickFile}
              disabled={uploading}
              aria-label="Upload UPI QR image"
              className="block w-full text-sm text-gray-700 file:mr-3 file:rounded-md file:border-0 file:bg-gray-100 file:px-3 file:py-1.5 file:text-sm file:font-medium hover:file:bg-gray-200"
            />
            <p className="text-xs text-gray-500">
              Shown on screen at settle so a customer can scan the till display.
              Upload straight from this device — no hosting needed.
            </p>
            {qrUrl && (
              <button
                type="button"
                onClick={removeQr}
                disabled={uploading}
                className="min-h-[36px] rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 disabled:opacity-40"
              >
                Remove QR
              </button>
            )}
          </div>
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {uploading && <p className="text-sm text-gray-500">Uploading…</p>}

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
