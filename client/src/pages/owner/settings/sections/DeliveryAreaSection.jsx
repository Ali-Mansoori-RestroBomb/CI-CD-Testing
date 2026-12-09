/**
 * DeliveryAreaSection — delivery area, charges, and ETA configuration.
 *
 * Source: original SettingsPage.jsx ~562-935
 * Gate: (r) => !!r?.settings?.deliveryEnabled || r?.segment === 'cloud_kitchen'
 *   — enforced at the category level in the registry (category id: 'delivery').
 *
 * Props: { restaurant, refetch, notify }
 *   Uses direct axios for saves (custom success messages + location-specific path).
 *   Uses notify('success'/'error', msg) for user feedback.
 *   Calls refetch() after successful saves.
 *
 * API calls (exact, from original):
 *   PATCH /restaurants/me  { location: { type, coordinates }, settings: { kitchenLocationArea } }
 *   PATCH /restaurants/me  { settings: { ...spread, deliveryCharge, deliveryAreaMode, ... } }
 *   GET   /public/geocode-pincode/:pin
 *   GET   /restaurants/me/delivery-qr?size=small|medium|large
 *
 * ui-ux-pro-max guidance:
 *   - tabular-nums on pin code inputs (number-tabular, Priority 6)
 *   - focus-visible rings on all interactive inputs (focus-states, Priority 1)
 *   - min-h touch targets on buttons (touch-target-size, Priority 2)
 *   - disabled/loading states on async actions (loading-buttons, Priority 2)
 *   - No emoji — inline SVG not used here (text-only section) (no-emoji-icons, Priority 4)
 */
import { useState, useEffect } from 'react';
import axios from '../../../../api/axiosInstance.js';
import Button from '../../../../components/ui/Button.jsx';
import Input from '../../../../components/ui/Input.jsx';

export default function DeliveryAreaSection({ restaurant, refetch, notify }) {
  const [deliveryAreaMode, setDeliveryAreaMode] = useState(
    restaurant?.settings?.deliveryAreaMode || 'radius',
  );
  const [deliveryRadius, setDeliveryRadius] = useState(
    restaurant?.settings?.deliveryRadius ?? 5,
  );
  const [outsideRadiusPolicy, setOutsideRadiusPolicy] = useState(
    restaurant?.settings?.outsideRadiusPolicy || 'block',
  );
  const [outsideRadiusSurcharge, setOutsideRadiusSurcharge] = useState(
    restaurant?.settings?.outsideRadiusSurcharge ?? 0,
  );
  const [outsideRadiusMaxKm, setOutsideRadiusMaxKm] = useState(
    restaurant?.settings?.outsideRadiusMaxKm ?? 8,
  );
  const [deliveryCharge, setDeliveryCharge] = useState(
    restaurant?.settings?.deliveryCharge ?? 0,
  );
  const [deliveryBufferMinutes, setDeliveryBufferMinutes] = useState(
    restaurant?.settings?.deliveryBufferMinutes ?? 20,
  );
  const [minutesPerKm, setMinutesPerKm] = useState(
    restaurant?.settings?.minutesPerKm ?? 4,
  );
  const [serviceablePinCodes, setServiceablePinCodes] = useState(
    restaurant?.settings?.serviceablePinCodes || [],
  );
  const [pincodeInput, setPincodeInput] = useState('');
  const [locationPinCode, setLocationPinCode] = useState('');
  const [locationAddress, setLocationAddress] = useState('');
  const [settingLocationFromPin, setSettingLocationFromPin] = useState(false);
  const [locationSet, setLocationSet] = useState(!!restaurant?.location?.coordinates?.length);
  const [saving, setSaving] = useState(false);

  // Re-sync on restaurant refresh
  useEffect(() => {
    if (restaurant?.settings) {
      setDeliveryAreaMode(restaurant.settings.deliveryAreaMode || 'radius');
      setDeliveryRadius(restaurant.settings.deliveryRadius ?? 5);
      setOutsideRadiusPolicy(restaurant.settings.outsideRadiusPolicy || 'block');
      setOutsideRadiusSurcharge(restaurant.settings.outsideRadiusSurcharge ?? 0);
      setOutsideRadiusMaxKm(restaurant.settings.outsideRadiusMaxKm ?? 8);
      setDeliveryCharge(restaurant.settings.deliveryCharge ?? 0);
      setDeliveryBufferMinutes(restaurant.settings.deliveryBufferMinutes ?? 20);
      setMinutesPerKm(restaurant.settings.minutesPerKm ?? 4);
      setServiceablePinCodes(restaurant.settings.serviceablePinCodes || []);
    }
  }, [restaurant?.settings]);

  useEffect(() => {
    setLocationSet(!!restaurant?.location?.coordinates?.length);
  }, [restaurant?.location]);

  // ---------------------------------------------------------------------------
  // Location handlers
  // ---------------------------------------------------------------------------

  const handleGpsLocation = () => {
    if (!navigator?.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        axios
          .patch('/restaurants/me', {
            location: {
              type: 'Point',
              coordinates: [pos.coords.longitude, pos.coords.latitude],
            },
            settings: { kitchenLocationArea: null },
          })
          .then(() => {
            refetch();
            setLocationSet(true);
            notify('success', 'Location saved');
          })
          .catch((e) => notify('error', e?.response?.data?.error || 'Failed'));
      },
      () => notify('error', 'Could not get location'),
      { enableHighAccuracy: true },
    );
  };

  const handlePinCodeLocation = async () => {
    if (locationPinCode.length !== 6) return;
    setSettingLocationFromPin(true);
    try {
      const { data } = await axios.get(`/public/geocode-pincode/${locationPinCode.trim()}`);
      if (data?.lat == null || data?.lng == null) {
        notify('error', 'Could not geocode pin code');
        return;
      }
      const [lng, lat] = [Number(data.lng), Number(data.lat)];
      await axios.patch('/restaurants/me', {
        location: { type: 'Point', coordinates: [lng, lat] },
        settings: { kitchenLocationArea: data.area || '' },
      });
      refetch();
      setLocationSet(true);
      notify('success', `Location set from pin code${data.area ? ` (${data.area})` : ''}`);
      setLocationPinCode('');
      setLocationAddress('');
    } catch (e) {
      notify('error', e?.response?.data?.error || 'Pin code not found in our database');
    } finally {
      setSettingLocationFromPin(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Main save handler
  // ---------------------------------------------------------------------------

  const handleSave = () => {
    setSaving(true);
    axios
      .patch('/restaurants/me', {
        settings: {
          ...restaurant?.settings,
          deliveryCharge: Number(deliveryCharge) || 0,
          deliveryAreaMode,
          deliveryRadius: Number(deliveryRadius) || 5,
          outsideRadiusPolicy,
          outsideRadiusSurcharge:
            outsideRadiusPolicy === 'surcharge' ? Number(outsideRadiusSurcharge) || 0 : undefined,
          outsideRadiusMaxKm:
            outsideRadiusPolicy === 'surcharge' ? Number(outsideRadiusMaxKm) || 8 : undefined,
          deliveryBufferMinutes: Number(deliveryBufferMinutes) || 20,
          minutesPerKm: Number(minutesPerKm) || 4,
          serviceablePinCodes: deliveryAreaMode === 'pincode' ? serviceablePinCodes : undefined,
        },
      })
      .then(() => {
        notify('success', 'Delivery settings saved');
        refetch();
      })
      .catch((err) => notify('error', err?.response?.data?.error || 'Failed'))
      .finally(() => setSaving(false));
  };

  // ---------------------------------------------------------------------------
  // QR download
  // ---------------------------------------------------------------------------

  const downloadQr = async (size) => {
    try {
      const base = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';
      const url = `${base.replace(/\/$/, '')}/restaurants/me/delivery-qr?size=${size}`;
      const res = await fetch(url, { credentials: 'include' });
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `delivery-qr-${size}.png`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      notify('error', 'Failed to download QR');
    }
  };

  const pwaBase = (
    import.meta.env.VITE_PWA_URL ||
    (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')
  ).replace(/\/$/, '');

  const deliveryUrl = `${pwaBase}/r/${restaurant?._id}/delivery`;

  return (
    <div>
      {/* Kitchen location */}
      <div className="mb-4">
        <label className="mb-2 block text-sm font-medium text-slate-700">Kitchen location</label>
        {locationSet ? (
          <p className="text-sm text-green-700">
            {restaurant?.settings?.kitchenLocationArea
              ? `Location set: ${restaurant.settings.kitchenLocationArea}`
              : 'Location set for radius checks'}
          </p>
        ) : (
          <p className="mb-2 text-sm text-amber-700">
            Location not set — radius mode will accept all orders
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={handleGpsLocation}>
            Use my current location
          </Button>
          <div className="flex min-w-[200px] flex-1 items-end gap-2">
            <input
              type="text"
              placeholder="Address (optional)"
              value={locationAddress}
              onChange={(e) => setLocationAddress(e.target.value)}
              className="flex-1 rounded border border-slate-200 px-2 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            />
            <input
              type="text"
              placeholder="Pin code (6 digits)"
              maxLength={6}
              value={locationPinCode}
              onChange={(e) => setLocationPinCode(e.target.value.replace(/\D/g, ''))}
              className="w-24 rounded border border-slate-200 px-2 py-1.5 text-sm tabular-nums font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={locationPinCode.length !== 6 || settingLocationFromPin}
              loading={settingLocationFromPin}
              onClick={handlePinCodeLocation}
            >
              Set from pin code
            </Button>
          </div>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Or enter address + pin code to set location via geocoding (fallback when GPS is
          unavailable)
        </p>
      </div>

      {/* Default delivery charge */}
      <div className="mb-4">
        <Input
          type="number"
          min={0}
          label="Default delivery charge (₹)"
          value={deliveryCharge}
          onChange={(e) => setDeliveryCharge(e.target.value)}
        />
      </div>

      {/* Area mode */}
      <div className="mb-4">
        <label className="mb-2 block text-sm font-medium text-slate-700">
          Delivery area mode
        </label>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setDeliveryAreaMode('radius')}
            className={`rounded-lg border px-4 py-2 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
              deliveryAreaMode === 'radius'
                ? 'border-orange-500 bg-orange-50 text-orange-700'
                : 'border-slate-200 hover:bg-slate-50'
            }`}
          >
            Radius (km)
          </button>
          <button
            type="button"
            onClick={() => setDeliveryAreaMode('pincode')}
            className={`rounded-lg border px-4 py-2 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
              deliveryAreaMode === 'pincode'
                ? 'border-orange-500 bg-orange-50 text-orange-700'
                : 'border-slate-200 hover:bg-slate-50'
            }`}
          >
            Pin codes
          </button>
        </div>
      </div>

      {/* Radius mode controls */}
      {deliveryAreaMode === 'radius' && (
        <div className="mb-4 space-y-3">
          <Input
            type="number"
            min={1}
            max={50}
            label="Delivery radius (km)"
            value={deliveryRadius}
            onChange={(e) => setDeliveryRadius(e.target.value)}
          />
          <div>
            <label className="mb-2 block text-sm font-medium text-slate-700">
              Outside radius
            </label>
            <div className="flex gap-4">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  checked={outsideRadiusPolicy === 'block'}
                  onChange={() => setOutsideRadiusPolicy('block')}
                />
                Block orders
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  checked={outsideRadiusPolicy === 'surcharge'}
                  onChange={() => setOutsideRadiusPolicy('surcharge')}
                />
                Accept with surcharge
              </label>
            </div>
          </div>
          {outsideRadiusPolicy === 'surcharge' && (
            <div className="flex gap-3">
              <Input
                type="number"
                min={0}
                label="Surcharge (₹)"
                value={outsideRadiusSurcharge}
                onChange={(e) => setOutsideRadiusSurcharge(e.target.value)}
              />
              <Input
                type="number"
                min={1}
                max={30}
                label="Max extended (km)"
                value={outsideRadiusMaxKm}
                onChange={(e) => setOutsideRadiusMaxKm(e.target.value)}
              />
            </div>
          )}
        </div>
      )}

      {/* Pin code mode controls */}
      {deliveryAreaMode === 'pincode' && (
        <div className="mb-4">
          <label className="mb-2 block text-sm font-medium text-slate-700">
            Serviceable pin codes
          </label>
          <p className="mb-2 text-xs text-slate-500">
            Default delivery charge: ₹{deliveryCharge}
          </p>
          <div className="mb-2 flex gap-2">
            <input
              type="text"
              placeholder="560001 or 560001, 560002"
              value={pincodeInput}
              onChange={(e) => setPincodeInput(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            />
            <Button
              size="sm"
              onClick={() => {
                const pins = pincodeInput
                  .split(/[,\s]+/)
                  .map((p) => p.trim().replace(/\D/g, ''))
                  .filter((p) => p.length === 6);
                if (pins.length === 0) return;
                const next = [...serviceablePinCodes];
                pins.forEach((pin) => {
                  if (!next.some((x) => x.pinCode === pin))
                    next.push({ pinCode: pin, deliveryCharge: null, label: '' });
                });
                setServiceablePinCodes(next);
                setPincodeInput('');
              }}
            >
              Add
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-600">
                  <th className="py-2 pr-3">Pin Code</th>
                  <th className="py-2 pr-3">Area Name</th>
                  <th className="py-2 pr-3">Delivery Charge (₹)</th>
                  <th className="py-2 pr-2">Use default</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {serviceablePinCodes.map((p, i) => {
                  const useDefault = p.deliveryCharge == null;
                  return (
                    <tr key={i} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-mono tabular-nums">{p.pinCode}</td>
                      <td className="py-2 pr-3">
                        <input
                          type="text"
                          placeholder="Area name"
                          value={p.label || ''}
                          onChange={(e) =>
                            setServiceablePinCodes((prev) =>
                              prev.map((x, j) =>
                                j === i ? { ...x, label: e.target.value } : x,
                              ),
                            )
                          }
                          className="w-24 rounded border border-slate-200 px-2 py-1 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-orange-500"
                        />
                      </td>
                      <td className="py-2 pr-3">
                        <input
                          type="number"
                          min={0}
                          placeholder="0"
                          value={useDefault ? '' : (p.deliveryCharge ?? '')}
                          onChange={(e) =>
                            setServiceablePinCodes((prev) =>
                              prev.map((x, j) =>
                                j === i
                                  ? {
                                      ...x,
                                      deliveryCharge:
                                        e.target.value === ''
                                          ? null
                                          : Number(e.target.value),
                                    }
                                  : x,
                              ),
                            )
                          }
                          disabled={useDefault}
                          className="w-16 rounded border border-slate-200 px-2 py-1 text-xs tabular-nums disabled:bg-slate-100 disabled:text-slate-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-orange-500"
                        />
                      </td>
                      <td className="py-2 pr-2">
                        <label className="flex items-center gap-1">
                          <input
                            type="checkbox"
                            checked={useDefault}
                            onChange={(e) =>
                              setServiceablePinCodes((prev) =>
                                prev.map((x, j) =>
                                  j === i
                                    ? {
                                        ...x,
                                        deliveryCharge: e.target.checked
                                          ? null
                                          : Number(deliveryCharge) || 0,
                                      }
                                    : x,
                                ),
                              )
                            }
                          />
                          <span className="text-xs">Default</span>
                        </label>
                      </td>
                      <td className="py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setServiceablePinCodes((prev) => prev.filter((_, j) => j !== i))
                          }
                          className="text-xs text-red-600 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-red-500"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {serviceablePinCodes.length === 0 && (
            <p className="py-3 text-sm text-slate-400">No pin codes added yet</p>
          )}
        </div>
      )}

      {/* ETA inputs */}
      <div className="mb-4 space-y-2">
        <Input
          type="number"
          min={5}
          max={60}
          label="Delivery buffer (minutes) — added to prep time for ETA"
          value={deliveryBufferMinutes}
          onChange={(e) => setDeliveryBufferMinutes(e.target.value)}
        />
        <Input
          type="number"
          min={1}
          max={10}
          step={0.5}
          label="Speed estimate (min/km) — for distance-based ETA"
          value={minutesPerKm}
          onChange={(e) => setMinutesPerKm(e.target.value)}
        />
      </div>

      {/* Ordering link */}
      <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
        <label className="mb-2 block text-sm font-medium text-slate-700">Your ordering link</label>
        <p className="mb-2 break-all font-mono text-sm text-slate-800">{deliveryUrl}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            navigator.clipboard
              ?.writeText(deliveryUrl)
              .then(() => notify('success', 'Link copied'))
              .catch(() => {});
          }}
        >
          Copy link
        </Button>
      </div>

      {/* QR download */}
      <div className="mb-4">
        <label className="mb-2 block text-sm font-medium text-slate-700">Download QR code</label>
        <div className="flex gap-2">
          {['small', 'medium', 'large'].map((s) => (
            <Button key={s} variant="outline" size="sm" onClick={() => downloadQr(s)}>
              {s}
            </Button>
          ))}
        </div>
      </div>

      <Button onClick={handleSave} disabled={saving} loading={saving}>
        Save delivery settings
      </Button>
    </div>
  );
}
