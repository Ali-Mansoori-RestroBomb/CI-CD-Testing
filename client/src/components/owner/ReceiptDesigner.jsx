import { useState, useEffect } from 'react';
import LogoUpload from './LogoUpload.jsx';
import { PRINTER_DOTS_58MM, PRINTER_DOTS_80MM } from '../../services/logoRaster.js';
import { loadLogoPrint, invalidateLogoPrint } from '../../services/logoPrint.js';

/**
 * MUST mirror the Mongoose defaults on Restaurant.settings.billLayout.
 *
 * This screen sends the whole layout object on save, so any default that
 * disagrees with the schema silently rewrites a field the owner never touched.
 * `showUpiQr` defaulted to false here while the schema defaults it to true —
 * merely opening this screen and pressing Save switched the UPI QR off for every
 * store that had not set it explicitly.
 */
const DEFAULT_BILL_LAYOUT = {
  showLogo: true,
  showGSTIN: true,
  showCustomerInfo: true,
  showCharges: true,
  showRoundOff: true,
  showUpiQr: true,
  businessName: '',
  addressLine: '',
  customFooter: '',
};

const MOCK_ITEMS = [
  { name: 'Cappuccino', qty: 2, price: 120 },
  { name: 'Croissant', qty: 1, price: 60 },
];

function ThermalPreview({ layout, restaurantName, logoPrint }) {
  const name = layout.businessName || restaurantName || 'Your Restaurant';
  const subtotal = MOCK_ITEMS.reduce((s, i) => s + i.qty * i.price, 0);
  const total = subtotal;

  return (
    <div
      data-testid="receipt-preview"
      className="mx-auto w-52 rounded border border-dashed border-gray-300 bg-white p-3 font-mono text-[11px] text-gray-800 leading-snug"
      style={{ fontFamily: 'monospace' }}
    >
      {/* Header */}
      {layout.showLogo !== false && logoPrint?.dataUrl && (
        <img src={logoPrint.dataUrl} alt="" className="mx-auto mb-1 max-h-14 max-w-full" />
      )}
      <p className="text-center font-bold text-gray-900 text-xs uppercase tracking-wide">
        {name}
      </p>
      {layout.addressLine && (
        <p className="text-center text-gray-600 mt-0.5">{layout.addressLine}</p>
      )}
      {layout.showGSTIN && (
        <p className="text-center text-gray-500 mt-0.5">GSTIN: 27XXXXX0000X1Z5</p>
      )}

      <p className="my-1 border-t border-dashed border-gray-300 pt-1 text-gray-500">
        {layout.showCustomerInfo && 'Customer: Guest'}
      </p>

      {/* Items */}
      <div className="space-y-0.5">
        {MOCK_ITEMS.map((item) => (
          <div key={item.name} className="flex justify-between">
            <span className="text-gray-800">
              {item.name} x{item.qty}
            </span>
            <span className="text-gray-800">₹{item.qty * item.price}</span>
          </div>
        ))}
      </div>

      <div className="my-1 border-t border-dashed border-gray-300" />

      {layout.showCharges && (
        <div className="flex justify-between text-gray-600">
          <span>Packaging</span>
          <span>₹20</span>
        </div>
      )}
      {layout.showRoundOff && (
        <div className="flex justify-between text-gray-600">
          <span>Round off</span>
          <span>-₹0.50</span>
        </div>
      )}

      <div className="my-1 border-t border-dashed border-gray-300" />
      <div className="flex justify-between font-bold text-gray-900">
        <span>TOTAL</span>
        <span>₹{total}</span>
      </div>

      {layout.showUpiQr && (
        <div className="mt-2 flex flex-col items-center gap-0.5">
          <div className="h-14 w-14 rounded border border-gray-300 bg-gray-100 flex items-center justify-center">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
              className="text-gray-400"
            >
              <rect x="3" y="3" width="7" height="7" />
              <rect x="14" y="3" width="7" height="7" />
              <rect x="3" y="14" width="7" height="7" />
              <rect x="14" y="14" width="3" height="3" />
            </svg>
          </div>
          <span className="text-gray-600">Scan to pay</span>
        </div>
      )}

      {layout.customFooter && (
        <p className="mt-1 border-t border-dashed border-gray-300 pt-1 text-center text-gray-600">
          {layout.customFooter}
        </p>
      )}
    </div>
  );
}

export default function ReceiptDesigner({ settings = {}, restaurant = {}, logoPrint: initialLogoPrint = null, onSave }) {
  const [logoPrint, setLogoPrint] = useState(initialLogoPrint);

  // /restaurants/me no longer carries the logo; load it for the preview.
  useEffect(() => {
    if (initialLogoPrint || !restaurant?.hasLogoPrint) return undefined;
    let alive = true;
    loadLogoPrint(restaurant).then((lp) => { if (alive && lp) setLogoPrint((prev) => prev ?? lp); });
    return () => { alive = false; };
  }, [restaurant?._id, restaurant?.hasLogoPrint]); // eslint-disable-line react-hooks/exhaustive-deps

  const [layout, setLayout] = useState(() => ({
    ...DEFAULT_BILL_LAYOUT,
    ...(settings.billLayout ?? {}),
  }));
  const [saving, setSaving] = useState(false);

  const toggle = (field) => {
    setLayout((prev) => ({ ...prev, [field]: !prev[field] }));
  };

  const setField = (field, value) => {
    setLayout((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ settings: { billLayout: layout } });
    } finally {
      setSaving(false);
    }
  };

  const TOGGLES = [
    { field: 'showLogo', label: 'Show logo' },
    { field: 'showGSTIN', label: 'Show GSTIN' },
    { field: 'showCustomerInfo', label: 'Show customer info' },
    { field: 'showCharges', label: 'Show charges' },
    { field: 'showRoundOff', label: 'Show round-off' },
    { field: 'showUpiQr', label: 'Show UPI QR' },
  ];

  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      {/* Controls */}
      <div className="flex-1 space-y-4">
        <div>
          <label
            htmlFor="receipt-business-name"
            className="mb-1 block text-sm font-medium text-gray-700"
          >
            Business name on receipt
          </label>
          <input
            id="receipt-business-name"
            type="text"
            value={layout.businessName ?? ''}
            placeholder={restaurant?.name ?? 'Your Restaurant'}
            onChange={(e) => setField('businessName', e.target.value)}
            className="w-full rounded border border-gray-200 px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-orange-400"
          />
        </div>

        <div>
          <label
            htmlFor="receipt-address-line"
            className="mb-1 block text-sm font-medium text-gray-700"
          >
            Address line
          </label>
          <input
            id="receipt-address-line"
            type="text"
            value={layout.addressLine ?? ''}
            placeholder="123 Main Street, City"
            onChange={(e) => setField('addressLine', e.target.value)}
            className="w-full rounded border border-gray-200 px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-orange-400"
          />
        </div>

        <fieldset className="rounded-lg border border-gray-200 p-4">
          <legend className="px-1 text-sm font-semibold text-gray-700">Logo</legend>
          {/* The logo raster must match the paper: 384 dots on 58mm, 576 on 80mm.
              Re-upload after changing paper width so the bitmap is regenerated. */}
          <LogoUpload
            logoPrint={logoPrint}
            paperDots={settings?.paperWidth === 80 ? PRINTER_DOTS_80MM : PRINTER_DOTS_58MM}
            onSaved={(d) => { invalidateLogoPrint(); setLogoPrint(d?.logoPrint ?? null); }}
          />
        </fieldset>

        <fieldset className="rounded-lg border border-gray-200 p-4">
          <legend className="px-1 text-sm font-semibold text-gray-700">Sections to include</legend>
          <div className="space-y-3">
            {TOGGLES.map(({ field, label }) => (
              <label key={field} className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  aria-label={label}
                  checked={!!layout[field]}
                  onChange={() => toggle(field)}
                  className="h-4 w-4"
                />
                <span className="text-sm text-gray-700">{label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label
            htmlFor="receipt-custom-footer"
            className="mb-1 block text-sm font-medium text-gray-700"
          >
            Custom footer text
          </label>
          <input
            id="receipt-custom-footer"
            type="text"
            value={layout.customFooter ?? ''}
            placeholder="Thank you for visiting!"
            onChange={(e) => setField('customFooter', e.target.value)}
            className="w-full rounded border border-gray-200 px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-orange-400"
          />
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

      {/* Live preview */}
      <div className="shrink-0">
        <p className="mb-2 text-xs font-medium text-gray-500 uppercase tracking-wide">
          Live preview
        </p>
        <ThermalPreview logoPrint={logoPrint} layout={layout} restaurantName={restaurant?.name} />
      </div>
    </div>
  );
}
