import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import { useRestaurant, useRefetchRestaurant } from '../../context/RestaurantContext.jsx';

/** Human label for the self-order experience value. */
export function experienceLabel(v) {
  return v === 'kiosk' ? 'Kiosk-style' : 'Standard menu';
}

const EXPERIENCE_OPTIONS = [
  { value: 'standard', label: 'Standard menu' },
  { value: 'kiosk', label: 'Kiosk-style' },
];

/**
 * Owner card: preview + print the store's universal "Scan to order" QR (the
 * counter self-order URL). Rendered only for counter-token / hybrid stores by
 * the parent page. The preview uses the base64 PNG from the JSON endpoint; the
 * PDF is fetched as a blob (carries the auth header) and downloaded.
 */
export default function SelfOrderQrCard() {
  const restaurant = useRestaurant();
  const refetchRestaurant = useRefetchRestaurant();
  const experience = restaurant?.settings?.selfOrderQr?.experience ?? 'standard';
  const [data, setData] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [savingExp, setSavingExp] = useState(false);

  const setExperience = async (value) => {
    if (value === experience || savingExp) return;
    setSavingExp(true);
    try {
      await axios.patch('/restaurants/me', { settings: { selfOrderQr: { experience: value } } });
      refetchRestaurant();
    } finally {
      setSavingExp(false);
    }
  };

  useEffect(() => {
    let alive = true;
    axios.get('/restaurants/me/self-order-qr')
      .then(({ data }) => { if (alive) setData(data); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const downloadPdf = async () => {
    setDownloading(true);
    try {
      const res = await axios.get('/restaurants/me/self-order-qr.pdf', { responseType: 'blob' });
      const href = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = href;
      a.download = 'self-order-qr.pdf';
      a.click();
      URL.revokeObjectURL(href);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <h3 className="text-base font-semibold text-gray-900">Self-order QR</h3>
      <p className="mt-1 text-sm text-gray-500">
        Print this and place it anywhere. Every scan is an independent order with its own token — customers sit wherever they like.
      </p>
      <div className="mt-4 flex items-center gap-4">
        <div className="flex h-40 w-40 items-center justify-center rounded-lg border border-gray-100 bg-gray-50">
          {data?.pngDataUrl
            ? <img src={data.pngDataUrl} alt="Self-order QR" className="h-36 w-36" />
            : <span className="text-xs text-gray-400">Loading…</span>}
        </div>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={downloadPdf}
            disabled={!data || downloading}
            className="inline-flex items-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16" />
            </svg>
            {downloading ? 'Preparing…' : 'Download PDF'}
          </button>
          {data?.url && <span className="max-w-[16rem] truncate text-xs text-gray-400">{data.url}</span>}
        </div>
      </div>

      <div className="mt-5 border-t border-gray-100 pt-4">
        <p className="text-sm font-medium text-gray-800">Scan opens</p>
        <p className="mt-0.5 text-xs text-gray-500">What customers see when they scan this QR.</p>
        <div className="mt-2 inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5">
          {EXPERIENCE_OPTIONS.map((opt) => {
            const active = experience === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setExperience(opt.value)}
                disabled={savingExp}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition disabled:opacity-60 ${
                  active ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {active && (
                  <svg className="h-3.5 w-3.5 text-primary-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m5 12 5 5L20 7" />
                  </svg>
                )}
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
