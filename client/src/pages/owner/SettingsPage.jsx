import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useRestaurant, useRefetchRestaurant } from '../../context/RestaurantContext.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import {
  subscribeForNewOrderNotifications,
  isPushSupported,
  getNotificationPermission,
  OWNER_PUSH_DEVICE_OK_KEY,
} from '../../utils/ownerPush.js';
import { getSegmentPlanName, hasPlanFeature } from '../../config/plans.js';
import { getBusinessSegmentMeta } from '../../config/businessSegments.js';
import { getSessions, revokeSession } from '../../api/sessions.js';

function ActiveSessions() {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [revoking, setRevoking] = useState(null);

  useEffect(() => {
    getSessions()
      .then(setSessions)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleRevoke = async (sessionId) => {
    if (!window.confirm('Remove this device? They will be signed out on their next action.')) return;
    setRevoking(sessionId);
    try {
      await revokeSession(sessionId);
      setSessions(prev => prev.filter(s => s.sessionId !== sessionId));
    } catch {
      alert('Failed to remove session. Try again.');
    } finally {
      setRevoking(null);
    }
  };

  if (loading) return <p className="text-sm text-gray-400">Loading sessions...</p>;
  if (!sessions.length) return <p className="text-sm text-gray-400">No active sessions found.</p>;

  const grouped = sessions.reduce((acc, s) => {
    const key = s.userId;
    if (!acc[key]) acc[key] = { userName: s.userName, userRole: s.userRole, sessions: [] };
    acc[key].sessions.push(s);
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      {Object.values(grouped).map((group) => (
        <div key={group.sessions[0].userId} className="border border-gray-200 rounded-lg p-4">
          <div className="flex items-center gap-2 mb-3">
            <span className="font-medium text-gray-800">{group.userName}</span>
            <span className="text-xs text-gray-400 capitalize">({group.userRole})</span>
          </div>
          <div className="space-y-2">
            {group.sessions.map((s) => (
              <div key={s.sessionId} className="flex items-center justify-between text-sm">
                <div className="text-gray-600">
                  <span>{s.browser}</span>
                  <span className="mx-1">·</span>
                  <span>{s.deviceType}</span>
                  <span className="mx-1">·</span>
                  <span>{s.ip}</span>
                  <span className="mx-1">·</span>
                  <span>{new Date(s.lastActive).toLocaleString()}</span>
                </div>
                {s.isCurrentSession ? (
                  <span className="text-xs text-green-600 font-medium ml-2 shrink-0">You</span>
                ) : (
                  <button
                    onClick={() => handleRevoke(s.sessionId)}
                    disabled={revoking === s.sessionId}
                    className="text-xs text-red-500 hover:underline disabled:opacity-40 ml-2 shrink-0"
                  >
                    {revoking === s.sessionId ? 'Removing...' : 'Remove'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function SettingsPage() {
  const restaurant = useRestaurant();
  const refetch = useRefetchRestaurant();
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  const [deliveryAreaMode, setDeliveryAreaMode] = useState(restaurant?.settings?.deliveryAreaMode || 'radius');
  const [deliveryRadius, setDeliveryRadius] = useState(restaurant?.settings?.deliveryRadius ?? 5);
  const [outsideRadiusPolicy, setOutsideRadiusPolicy] = useState(restaurant?.settings?.outsideRadiusPolicy || 'block');
  const [outsideRadiusSurcharge, setOutsideRadiusSurcharge] = useState(restaurant?.settings?.outsideRadiusSurcharge ?? 0);
  const [outsideRadiusMaxKm, setOutsideRadiusMaxKm] = useState(restaurant?.settings?.outsideRadiusMaxKm ?? 8);
  const [deliveryCharge, setDeliveryCharge] = useState(restaurant?.settings?.deliveryCharge ?? 0);
  const [deliveryBufferMinutes, setDeliveryBufferMinutes] = useState(restaurant?.settings?.deliveryBufferMinutes ?? 20);
  const [minutesPerKm, setMinutesPerKm] = useState(restaurant?.settings?.minutesPerKm ?? 4);
  const [serviceablePinCodes, setServiceablePinCodes] = useState(restaurant?.settings?.serviceablePinCodes || []);
  const [pincodeInput, setPincodeInput] = useState('');
  const [locationPinCode, setLocationPinCode] = useState('');
  const [locationAddress, setLocationAddress] = useState('');
  const [settingLocationFromPin, setSettingLocationFromPin] = useState(false);
  const [locationSet, setLocationSet] = useState(!!restaurant?.location?.coordinates?.length);
  const [pushSubscribing, setPushSubscribing] = useState(false);
  const [pushError, setPushError] = useState('');
  const [pushSuccess, setPushSuccess] = useState('');
  const [printerType, setPrinterType] = useState(restaurant?.settings?.printerType || 'none');
  const [printerUrl, setPrinterUrl] = useState(restaurant?.settings?.printerUrl || '');
  const [lanPrinterIp, setLanPrinterIp] = useState(restaurant?.settings?.lanPrinterIp || '');
  const [lanPrinterPort, setLanPrinterPort] = useState(restaurant?.settings?.lanPrinterPort ?? 9100);
  const [printerSaving, setPrinterSaving] = useState(false);
  const [kotEnabled, setKotEnabled] = useState(restaurant?.settings?.kot?.enabled !== false);
  const [kotSaving, setKotSaving] = useState(false);
  const [kotTestBusy, setKotTestBusy] = useState(false);
  const [tableSessionIdleTimeoutMinutes, setTableSessionIdleTimeoutMinutes] = useState(
    restaurant?.settings?.tableSessionIdleTimeoutMinutes ?? 0
  );
  const [sessionIdleSaving, setSessionIdleSaving] = useState(false);
  const [fastPosCaptureCustomer, setFastPosCaptureCustomer] = useState(
    restaurant?.settings?.fastPos?.captureCustomer ?? true
  );
  const [fastPosSaving, setFastPosSaving] = useState(false);
  const [relayKeys, setRelayKeys] = useState([]);
  const [relayKeysLoading, setRelayKeysLoading] = useState(false);
  const [relayKeyBusy, setRelayKeyBusy] = useState(false);
  const [newRelayLabel, setNewRelayLabel] = useState('');
  const [newRelayKeyOnce, setNewRelayKeyOnce] = useState('');
  const [printAgentTokenOnce, setPrintAgentTokenOnce] = useState('');
  const [printAgentBusy, setPrintAgentBusy] = useState(false);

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
      setPrinterType(restaurant.settings.printerType || 'none');
      setPrinterUrl(restaurant.settings.printerUrl || '');
      setLanPrinterIp(restaurant.settings.lanPrinterIp || '');
      setLanPrinterPort(restaurant.settings.lanPrinterPort ?? 9100);
      setKotEnabled(restaurant.settings.kot?.enabled !== false);
      setTableSessionIdleTimeoutMinutes(restaurant.settings.tableSessionIdleTimeoutMinutes ?? 0);
      setFastPosCaptureCustomer(restaurant.settings.fastPos?.captureCustomer ?? true);
    }
  }, [restaurant?.settings]);

  useEffect(() => {
    setLocationSet(!!restaurant?.location?.coordinates?.length);
  }, [restaurant?.location]);

  const testPrintKOT = async () => {
    setKotTestBusy(true);
    setError('');
    try {
      const res = await axios.post('/restaurants/me/settings/test-print?type=kot');
      setSuccess(res.data?.message || 'Test KOT sent');
      setTimeout(() => setSuccess(''), 2500);
    } catch (err) {
      setError(err.response?.data?.error || 'Test print failed');
    } finally {
      setKotTestBusy(false);
    }
  };

  const loadPrintRelayKeys = () => {
    if (!restaurant?._id) return;
    setRelayKeysLoading(true);
    axios
      .get('/restaurants/me/print-relay-keys')
      .then((res) => setRelayKeys(Array.isArray(res.data) ? res.data : []))
      .catch(() => setRelayKeys([]))
      .finally(() => setRelayKeysLoading(false));
  };

  useEffect(() => {
    loadPrintRelayKeys();
  }, [restaurant?._id]);

  const businessMeta = getBusinessSegmentMeta(restaurant?.segment);

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Settings" description="General configuration for your place" />

      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      {success && <Alert variant="success" className="mb-4">{success}</Alert>}

      <Card className="mb-6">
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Business type</h2>
        <p className="mb-4 text-sm text-gray-500">
          This controls the language, navigation, and features you see across your dashboard. It is set during initial
          setup and cannot be changed here. Contact platform support if you need a different type.
        </p>
        <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3">
          <div className="flex items-start gap-3">
            {businessMeta.emoji ? <span className="text-2xl leading-none">{businessMeta.emoji}</span> : null}
            <div>
              <p className="font-semibold text-gray-900">{businessMeta.label}</p>
              {businessMeta.desc ? <p className="mt-0.5 text-sm text-gray-600">{businessMeta.desc}</p> : null}
            </div>
          </div>
        </div>
      </Card>

      {restaurant?.segment === 'qsr' && (
        <Card className="mb-6">
          <h2 className="mb-1 text-lg font-semibold text-gray-900">QSR / Counter settings</h2>
          <p className="mb-4 text-sm text-gray-500">
            Configure your counter ordering flow, kiosk, and token system.
          </p>

          <div className="space-y-4">
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <label className="mb-1 block text-sm font-medium text-gray-700">Ordering flow</label>
              <p className="text-sm text-gray-600">
                Mode: <span className="font-semibold">{restaurant?.settings?.orderingFlow?.mode === 'guided' ? 'Guided (decision tree)' : 'Direct (category tabs)'}</span>
              </p>
              <p className="mt-1 text-xs text-gray-500">
                Configure your ordering flow and decision tree from the <a href="/ordering-flow" className="text-primary-600 underline">Ordering Flow</a> page.
              </p>
            </div>

            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <label className="mb-1 block text-sm font-medium text-gray-700">Counter QR link (for customers in line)</label>
              <p className="mb-1 text-xs text-gray-500">Print this QR and place it at the counter. Customers scan to order from their phone.</p>
              <p className="mb-2 break-all font-mono text-sm text-gray-800">
                {(import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '')}/r/{restaurant?._id}/counter
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const url = (import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '') + '/r/' + restaurant?._id + '/counter';
                  navigator.clipboard?.writeText(url).then(() => { setSuccess('Counter link copied'); setTimeout(() => setSuccess(''), 2000); }).catch(() => {});
                }}
              >
                Copy counter link
              </Button>
            </div>

            <div className="rounded-lg border border-primary-200 bg-primary-50 p-4">
              <label className="mb-1 block text-sm font-medium text-gray-700">Kiosk mode (tablet at counter)</label>
              <p className="mb-1 text-xs text-gray-500">Open this URL on a tablet and place it at the counter. Customers tap to order, get a token, and the screen auto-resets for the next person.</p>
              <p className="mb-2 break-all font-mono text-sm text-gray-800">
                {(import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '')}/r/{restaurant?._id}/kiosk
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const url = (import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '') + '/r/' + restaurant?._id + '/kiosk';
                    navigator.clipboard?.writeText(url).then(() => { setSuccess('Kiosk link copied'); setTimeout(() => setSuccess(''), 2000); }).catch(() => {});
                  }}
                >
                  Copy kiosk link
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const url = (import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '') + '/r/' + restaurant?._id + '/kiosk';
                    window.open(url, '_blank');
                  }}
                >
                  Open kiosk
                </Button>
              </div>
            </div>

            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <label className="mb-1 block text-sm font-medium text-gray-700">Takeaway</label>
              <p className="text-sm text-gray-600">
                Takeaway is <span className="font-semibold">{restaurant?.settings?.takeawayEnabled ? 'enabled' : 'disabled'}</span> for counter orders.
              </p>
            </div>
          </div>
        </Card>
      )}

      {hasPlanFeature(restaurant, 'fastPos') && (
        <Card className="mb-6">
          <h2 className="mb-1 text-lg font-semibold text-gray-900">Fast POS</h2>
          <p className="mb-4 text-sm text-gray-500">
            Counter-style quick order screen for cafe and QSR counters.
          </p>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={fastPosCaptureCustomer}
              disabled={fastPosSaving}
              onChange={(e) => {
                const next = e.target.checked;
                setFastPosCaptureCustomer(next);
                setError('');
                setFastPosSaving(true);
                axios
                  .patch('/restaurants/me', {
                    settings: { fastPos: { captureCustomer: next } },
                  })
                  .then(() => {
                    setSuccess('Fast POS settings saved');
                    refetch();
                    setTimeout(() => setSuccess(''), 2000);
                  })
                  .catch((err) => {
                    setFastPosCaptureCustomer(!next);
                    setError(err.response?.data?.error || 'Failed to save');
                  })
                  .finally(() => setFastPosSaving(false));
              }}
            />
            <span>
              <span className="block text-sm font-medium text-gray-800">Capture customer name &amp; phone</span>
              <span className="block text-xs text-gray-500">
                Shows a name + phone row at the top of Fast POS. Turn off for high-volume counters where typing slows staff down.
              </span>
            </span>
          </label>
        </Card>
      )}

      {(restaurant?.settings?.deliveryEnabled || restaurant?.segment === 'cloud_kitchen') && (
        <Card className="mb-6">
          <h2 className="mb-1 text-lg font-semibold text-gray-900">Delivery area</h2>
          <p className="mb-4 text-sm text-gray-500">
            Configure how delivery areas and fees are determined. For radius mode, set your kitchen location for accurate distance checks.
          </p>

          <div className="mb-4">
            <label className="mb-2 block text-sm font-medium text-gray-700">Kitchen location</label>
            {locationSet ? (
              <p className="text-sm text-green-700">
                {restaurant?.settings?.kitchenLocationArea
                  ? `Location set: ${restaurant.settings.kitchenLocationArea}`
                  : 'Location set for radius checks'}
              </p>
            ) : (
              <p className="mb-2 text-sm text-amber-700">Location not set — radius mode will accept all orders</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!navigator?.geolocation) return;
                    navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      axios.patch('/restaurants/me', {
                        location: {
                          type: 'Point',
                          coordinates: [pos.coords.longitude, pos.coords.latitude],
                        },
                        settings: { kitchenLocationArea: null },
                      }).then(() => { refetch(); setLocationSet(true); setSuccess('Location saved'); setTimeout(() => setSuccess(''), 2000); }).catch((e) => setError(e.response?.data?.error || 'Failed'));
                  },
                    () => setError('Could not get location'),
                    { enableHighAccuracy: true }
                  );
                }}
              >
                Use my current location
              </Button>
              <div className="flex items-end gap-2 flex-1 min-w-[200px]">
                <input
                  type="text"
                  placeholder="Address (optional)"
                  value={locationAddress}
                  onChange={(e) => setLocationAddress(e.target.value)}
                  className="flex-1 rounded border border-gray-200 px-2 py-1.5 text-sm"
                />
                <input
                  type="text"
                  placeholder="Pin code (6 digits)"
                  maxLength={6}
                  value={locationPinCode}
                  onChange={(e) => setLocationPinCode(e.target.value.replace(/\D/g, ''))}
                  className="w-24 rounded border border-gray-200 px-2 py-1.5 text-sm font-mono"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={locationPinCode.length !== 6 || settingLocationFromPin}
                  loading={settingLocationFromPin}
                  onClick={async () => {
                    if (locationPinCode.length !== 6) return;
                    setError('');
                    setSettingLocationFromPin(true);
                    try {
                      const { data } = await axios.get(`/public/geocode-pincode/${locationPinCode.trim()}`);
                      if (data?.lat == null || data?.lng == null) {
                        setError('Could not geocode pin code');
                        return;
                      }
                      const [lng, lat] = [Number(data.lng), Number(data.lat)];
                      await axios.patch('/restaurants/me', {
                        location: { type: 'Point', coordinates: [lng, lat] },
                        settings: { kitchenLocationArea: data.area || '' },
                      });
                      refetch();
                      setLocationSet(true);
                      setSuccess(`Location set from pin code${data.area ? ` (${data.area})` : ''}`);
                      setTimeout(() => setSuccess(''), 2000);
                      setLocationPinCode('');
                      setLocationAddress('');
                    } catch (e) {
                      setError(e.response?.data?.error || 'Pin code not found in our database');
                    } finally {
                      setSettingLocationFromPin(false);
                    }
                  }}
                >
                  Set from pin code
                </Button>
              </div>
            </div>
            <p className="mt-1 text-xs text-gray-500">Or enter address + pin code to set location via geocoding (fallback when GPS is unavailable)</p>
          </div>

          <div className="mb-4">
            <Input
              type="number"
              min={0}
              label="Default delivery charge (₹)"
              value={deliveryCharge}
              onChange={(e) => setDeliveryCharge(e.target.value)}
            />
          </div>

          <div className="mb-4">
            <label className="mb-2 block text-sm font-medium text-gray-700">Delivery area mode</label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeliveryAreaMode('radius')}
                className={`rounded-lg border px-4 py-2 text-sm font-medium ${deliveryAreaMode === 'radius' ? 'border-primary-500 bg-primary-50' : 'border-gray-200'}`}
              >
                Radius (km)
              </button>
            <button
              type="button"
                onClick={() => setDeliveryAreaMode('pincode')}
                className={`rounded-lg border px-4 py-2 text-sm font-medium ${deliveryAreaMode === 'pincode' ? 'border-primary-500 bg-primary-50' : 'border-gray-200'}`}
              >
                Pin codes
              </button>
            </div>
          </div>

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
                <label className="mb-2 block text-sm font-medium text-gray-700">Outside radius</label>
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

          {deliveryAreaMode === 'pincode' && (
            <div className="mb-4">
              <label className="mb-2 block text-sm font-medium text-gray-700">Serviceable pin codes</label>
              <p className="mb-2 text-xs text-gray-500">Default delivery charge: ₹{deliveryCharge}</p>
              <div className="flex gap-2 mb-2">
                <input
                  type="text"
                  placeholder="560001 or 560001, 560002"
                  value={pincodeInput}
                  onChange={(e) => setPincodeInput(e.target.value)}
                  className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
                <Button
                  size="sm"
                  onClick={() => {
                    const pins = pincodeInput.split(/[,\s]+/).map((p) => p.trim().replace(/\D/g, '')).filter((p) => p.length === 6);
                    if (pins.length === 0) return;
                    const next = [...serviceablePinCodes];
                    pins.forEach((pin) => {
                      if (!next.some((x) => x.pinCode === pin)) next.push({ pinCode: pin, deliveryCharge: null, label: '' });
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
                    <tr className="border-b border-gray-200 text-left text-gray-600">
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
                        <tr key={i} className="border-b border-gray-100">
                          <td className="py-2 pr-3 font-mono">{p.pinCode}</td>
                          <td className="py-2 pr-3">
                            <input
                              type="text"
                              placeholder="Area name"
                              value={p.label || ''}
                              onChange={(e) => setServiceablePinCodes((prev) => prev.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
                              className="w-24 rounded border border-gray-200 px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="py-2 pr-3">
                            <input
                              type="number"
                              min={0}
                              placeholder="0"
                              value={useDefault ? '' : (p.deliveryCharge ?? '')}
                              onChange={(e) => setServiceablePinCodes((prev) => prev.map((x, j) => j === i ? { ...x, deliveryCharge: e.target.value === '' ? null : Number(e.target.value) } : x))}
                              disabled={useDefault}
                              className="w-16 rounded border border-gray-200 px-2 py-1 text-xs disabled:bg-gray-100 disabled:text-gray-400"
                            />
                          </td>
                          <td className="py-2 pr-2">
                            <label className="flex items-center gap-1">
                              <input
                                type="checkbox"
                                checked={useDefault}
                                onChange={(e) => setServiceablePinCodes((prev) => prev.map((x, j) => j === i ? { ...x, deliveryCharge: e.target.checked ? null : Number(deliveryCharge) || 0 } : x))}
                              />
                              <span className="text-xs">Default</span>
                            </label>
                          </td>
                          <td className="py-2">
                            <button type="button" onClick={() => setServiceablePinCodes((prev) => prev.filter((_, j) => j !== i))} className="text-red-600 text-xs hover:underline">Remove</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {serviceablePinCodes.length === 0 && (
                <p className="py-3 text-sm text-gray-400">No pin codes added yet</p>
              )}
            </div>
          )}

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

          <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
            <label className="mb-2 block text-sm font-medium text-gray-700">Your ordering link</label>
            <p className="mb-2 break-all font-mono text-sm text-gray-800">
              {(import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '')}/r/{restaurant?._id}/delivery
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const url = (import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '') + '/r/' + restaurant?._id + '/delivery';
                navigator.clipboard.writeText(url).then(() => { setSuccess('Link copied'); setTimeout(() => setSuccess(''), 2000); }).catch(() => {});
              }}
            >
              Copy link
            </Button>
          </div>

          <div className="mb-4">
            <label className="mb-2 block text-sm font-medium text-gray-700">Download QR code</label>
            <div className="flex gap-2">
              {['small', 'medium', 'large'].map((s) => (
                <Button
                  key={s}
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try {
                      const base = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';
                      const url = `${base.replace(/\/$/, '')}/restaurants/me/delivery-qr?size=${s}`;
                      const res = await fetch(url, { credentials: 'include' });
                      const blob = await res.blob();
                      const a = document.createElement('a');
                      a.href = URL.createObjectURL(blob);
                      a.download = `delivery-qr-${s}.png`;
                      a.click();
                      URL.revokeObjectURL(a.href);
                    } catch (e) {
                      setError('Failed to download');
                    }
                  }}
                >
                  {s}
                </Button>
              ))}
            </div>
          </div>

          <Button
            onClick={() => {
              setError('');
              setSaving(true);
              axios
                .patch('/restaurants/me', {
                  settings: {
                    ...restaurant?.settings,
                    deliveryCharge: Number(deliveryCharge) || 0,
                    deliveryAreaMode,
                    deliveryRadius: Number(deliveryRadius) || 5,
                    outsideRadiusPolicy,
                    outsideRadiusSurcharge: outsideRadiusPolicy === 'surcharge' ? Number(outsideRadiusSurcharge) || 0 : undefined,
                    outsideRadiusMaxKm: outsideRadiusPolicy === 'surcharge' ? Number(outsideRadiusMaxKm) || 8 : undefined,
                    deliveryBufferMinutes: Number(deliveryBufferMinutes) || 20,
                    minutesPerKm: Number(minutesPerKm) || 4,
                    serviceablePinCodes: deliveryAreaMode === 'pincode' ? serviceablePinCodes : undefined,
                  },
                })
                .then(() => {
                  setSuccess('Delivery settings saved');
                  refetch();
                  setTimeout(() => setSuccess(''), 2000);
                })
                .catch((err) => setError(err.response?.data?.error || 'Failed'))
                .finally(() => setSaving(false));
            }}
            disabled={saving}
            loading={saving}
          >
            Save delivery settings
          </Button>
        </Card>
      )}

      {restaurant?.segment !== 'cloud_kitchen' && (
        <Card className="mb-6">
          <h2 className="mb-1 text-lg font-semibold text-gray-900">Dine-in table sessions</h2>
          <p className="mb-4 text-sm text-gray-500">
            If customers scan a table QR but never place an order, you can automatically free the table after a period
            with no activity. Sessions that already have orders or a bill request are never closed this way.
          </p>
          <div className="mb-4 max-w-md">
            <label className="mb-1 block text-sm font-medium text-gray-700" htmlFor="idle-timeout">
              Auto-close empty session after (minutes)
            </label>
            <Input
              id="idle-timeout"
              type="number"
              min={0}
              max={1440}
              value={tableSessionIdleTimeoutMinutes}
              onChange={(e) => setTableSessionIdleTimeoutMinutes(Math.max(0, parseInt(e.target.value, 10) || 0))}
            />
            <p className="mt-1 text-xs text-gray-500">0 = off. Typical values: 10–15. Checked every 2 minutes on the server.</p>
          </div>
          <Button
            onClick={() => {
              setError('');
              setSessionIdleSaving(true);
              axios
                .patch('/restaurants/me', {
                  settings: {
                    ...restaurant?.settings,
                    tableSessionIdleTimeoutMinutes: Math.min(
                      1440,
                      Math.max(0, Number(tableSessionIdleTimeoutMinutes) || 0)
                    ),
                  },
                })
                .then(() => {
                  setSuccess('Table session timeout saved');
                  refetch();
                  setTimeout(() => setSuccess(''), 2000);
                })
                .catch((err) => setError(err.response?.data?.error || 'Failed to save'))
                .finally(() => setSessionIdleSaving(false));
            }}
            disabled={sessionIdleSaving}
            loading={sessionIdleSaving}
          >
            Save
          </Button>
        </Card>
      )}

      <Card className="mb-6">
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Receipt printer</h2>
        <p className="mb-4 text-sm text-gray-500">
          <strong>LAN</strong> sends ESC/POS to a thermal printer on your network (raw TCP, usually port 9100).
          <strong className="ml-1">USB</strong> prints via WebUSB from this computer (Chrome/Edge, HTTPS or localhost — plug in the cable).
          <strong className="ml-1">Bluetooth</strong> prints from this browser via Web Bluetooth (Chrome/Edge only).
          <strong className="ml-1">Browser print</strong> opens your system print dialog (any printer the device already knows).
          <strong className="ml-1">Network (URL)</strong> posts invoice PDFs over HTTP. <strong className="ml-1">Table map</strong> and{' '}
          <strong>manage bill</strong> use your selected mode — same bill data, different transport.
        </p>
        <div className="mb-4">
          <label className="mb-1 block text-sm font-medium text-gray-700">Printer type</label>
          <select
            value={printerType}
            onChange={(e) => setPrinterType(e.target.value)}
            className="w-full max-w-md rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20"
          >
            <option value="none">None</option>
            <option value="lan">LAN thermal (ESC/POS)</option>
            <option value="usb">USB (direct — plug &amp; print)</option>
            <option value="local">Bluetooth (this device)</option>
            <option value="network">Network URL (PDF invoices)</option>
            <option value="browser">Browser print (any printer)</option>
          </select>
        </div>
        {printerType === 'lan' && (
          <div className="mb-4 grid max-w-md gap-3 sm:grid-cols-2">
            <Input
              label="Printer IP or hostname"
              placeholder="192.168.1.50"
              value={lanPrinterIp}
              onChange={(e) => setLanPrinterIp(e.target.value)}
            />
            <Input
              type="number"
              min={1}
              max={65535}
              label="Port"
              value={lanPrinterPort}
              onChange={(e) => setLanPrinterPort(e.target.value)}
            />
          </div>
        )}
        {printerType === 'network' && (
          <div className="mb-4 max-w-md">
            <Input
              label="Printer URL (HTTP POST PDF)"
              placeholder="https://..."
              value={printerUrl}
              onChange={(e) => setPrinterUrl(e.target.value)}
            />
          </div>
        )}
        {printerType === 'usb' && (
          <p className="mb-4 text-sm text-amber-800">
            Plug your thermal printer into USB on this machine. Use <strong>Orders</strong> or <strong>Table map</strong> to print;
            Chrome or Edge will ask to connect to the device. macOS may block WebUSB if the system printer driver has claimed the
            USB port — Windows often works more reliably. Requires HTTPS (production) or localhost (development).
          </p>
        )}
        {printerType === 'browser' && (
          <p className="mb-4 text-sm text-gray-600">
            Opens your device&apos;s print dialog (no extra browser tab). Works with any printer your device can see. You still confirm once in the system print dialog — browsers cannot send silently to the default printer.
          </p>
        )}
        {printerType === 'local' && (
          <p className="mb-4 text-sm text-amber-800">
            Use <strong>Orders</strong> → Print receipt / Print bill. Your browser will ask to pair the printer.
            Safari and Firefox do not support Web Bluetooth.
          </p>
        )}
        {/* KOT — Kitchen Order Tickets */}
        <div className="mt-6 border-t border-gray-200 pt-4">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="font-semibold text-gray-900">Kitchen Order Tickets (KOT)</h4>
              <p className="text-sm text-gray-600">
                Print a kitchen-formatted slip alongside the bill on every order.
              </p>
            </div>
            <label className="relative inline-flex cursor-pointer items-center">
              <input
                type="checkbox"
                className="sr-only peer"
                checked={kotEnabled}
                disabled={kotSaving}
                onChange={(e) => {
                  const next = e.target.checked;
                  setKotEnabled(next);
                  setError('');
                  setKotSaving(true);
                  axios
                    .patch('/restaurants/me', {
                      settings: { kot: { enabled: next } },
                    })
                    .then(() => {
                      setSuccess('KOT setting saved');
                      refetch();
                      setTimeout(() => setSuccess(''), 2000);
                    })
                    .catch((err) => {
                      setKotEnabled(!next);
                      setError(err.response?.data?.error || 'Failed to save KOT setting');
                    })
                    .finally(() => setKotSaving(false));
                }}
              />
              <div className="w-11 h-6 bg-gray-200 peer-checked:bg-orange-500 rounded-full peer peer-checked:after:translate-x-full after:absolute after:left-[2px] after:top-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all" />
            </label>
          </div>
          <button
            type="button"
            onClick={testPrintKOT}
            disabled={kotTestBusy}
            className="mt-3 px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 disabled:opacity-50 rounded border border-gray-300"
          >
            {kotTestBusy ? 'Sending…' : 'Test print KOT'}
          </button>
        </div>

        <Button
          onClick={() => {
            setError('');
            setPrinterSaving(true);
            axios
              .patch('/restaurants/me', {
                settings: {
                  ...restaurant?.settings,
                  printerType,
                  printerUrl: printerType === 'network' ? printerUrl.trim() : undefined,
                  lanPrinterIp: printerType === 'lan' ? lanPrinterIp.trim() : undefined,
                  lanPrinterPort: printerType === 'lan' ? Number(lanPrinterPort) || 9100 : undefined,
                },
              })
              .then(() => {
                setSuccess('Printer settings saved');
                refetch();
                setTimeout(() => setSuccess(''), 2500);
              })
              .catch((err) => setError(err.response?.data?.error || 'Failed to save printer'))
              .finally(() => setPrinterSaving(false));
          }}
          disabled={printerSaving}
          loading={printerSaving}
        >
          Save printer settings
        </Button>

        <div className="mt-8 border-t border-gray-200 pt-6">
          <h3 className="mb-1 text-base font-semibold text-gray-900">Print relay (cloud)</h3>
          <p className="mb-3 text-sm text-gray-600">
            If your API runs in the cloud and the thermal printer is only on the restaurant LAN, set{' '}
            <code className="rounded bg-gray-100 px-1 text-xs">PRINT_MODE=relay</code> on the server. Use{' '}
            <strong>either</strong> the WebSocket print agent below <strong>or</strong> the polling relay (
            <code className="rounded bg-gray-100 px-1 text-xs">tools/print-relay.js</code>
            ) — not both on the same restaurant, or duplicate receipts are possible. Keep{' '}
            <strong className="font-medium">Printer type = LAN</strong> with your printer IP/port so receipts queue
            correctly; the on-site agent sends ESC/POS to that printer.
          </p>

          <div className="mb-6 rounded-lg border border-gray-200 bg-white p-4">
            <h4 className="mb-1 text-sm font-semibold text-gray-900">WebSocket print agent (recommended)</h4>
            <p className="mb-3 text-xs text-gray-600">
              Run the <code className="rounded bg-gray-50 px-1">print-agent/</code> Node app on your billing PC. It
              connects to the cloud with a long-lived token and prints silently (USB or network printer from .env).
            </p>
            {printAgentTokenOnce && (
              <Alert variant="warning" className="mb-3">
                <p className="mb-2 text-sm font-medium">Copy into the agent&apos;s .env as AGENT_TOKEN</p>
                <p className="mb-2 break-all font-mono text-xs text-gray-800">{printAgentTokenOnce}</p>
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(printAgentTokenOnce).then(() => {
                      setSuccess('Agent token copied');
                      setTimeout(() => setSuccess(''), 2000);
                    });
                  }}
                >
                  Copy token
                </Button>
                <p className="mt-2 text-xs text-gray-600">
                  This token is only shown once here after generate. Regenerating invalidates the previous agent.
                </p>
              </Alert>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={printAgentBusy}
                loading={printAgentBusy}
                onClick={() => {
                  if (
                    restaurant?.hasPrintAgentToken &&
                    !window.confirm('Regenerate token? Any running print agent must update its .env and restart.')
                  )
                    return;
                  setError('');
                  setPrintAgentBusy(true);
                  setPrintAgentTokenOnce('');
                  axios
                    .post('/restaurants/me/print-agent-token')
                    .then((res) => {
                      setPrintAgentTokenOnce(res.data?.token || '');
                      refetch();
                      setSuccess(restaurant?.hasPrintAgentToken ? 'New token issued' : 'Token created');
                      setTimeout(() => setSuccess(''), 2500);
                    })
                    .catch((err) => setError(err.response?.data?.error || 'Could not create agent token'))
                    .finally(() => setPrintAgentBusy(false));
                }}
              >
                {restaurant?.hasPrintAgentToken ? 'Regenerate agent token' : 'Generate agent token'}
              </Button>
              {restaurant?.hasPrintAgentToken && !printAgentTokenOnce && (
                <span className="text-xs text-gray-500">A token is active on this restaurant.</span>
              )}
            </div>
            <div className="mt-3 space-y-3">
              <a
                href="/downloads/RestroBombPrintAgent-Setup.exe"
                className="inline-flex items-center gap-2 rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-gray-800"
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3" />
                </svg>
                Download Print Agent for Windows
              </a>
              <ol className="list-decimal space-y-1 pl-4 text-xs text-gray-600">
                <li>Download and install the Print Agent on your restaurant PC</li>
                <li>Paste this token when the setup wizard opens</li>
                <li>Select your printer and click Test Print</li>
              </ol>
              <details className="text-xs text-gray-400">
                <summary className="cursor-pointer hover:text-gray-600">Advanced: Linux / Raspberry Pi setup</summary>
                <ol className="mt-2 list-decimal space-y-1 pl-4 text-gray-500">
                  <li>
                    From the repo, open <code className="rounded bg-gray-50 px-1">print-agent/</code>, run{' '}
                    <code className="rounded bg-gray-50 px-1">npm install</code>, copy{' '}
                    <code className="rounded bg-gray-50 px-1">.env.example</code> to <code className="rounded bg-gray-50 px-1">.env</code>.
                  </li>
                  <li>
                    Set <code className="rounded bg-gray-50 px-1">SERVER_URL</code>,{' '}
                    <code className="rounded bg-gray-50 px-1">AGENT_TOKEN</code>, and{' '}
                    <code className="rounded bg-gray-50 px-1">PRINTER_IP</code>.
                  </li>
                  <li>
                    Run <code className="rounded bg-gray-50 px-1">node index.js</code> or use{' '}
                    <code className="rounded bg-gray-50 px-1">install-linux.sh</code> for systemd.
                  </li>
                </ol>
              </details>
            </div>
          </div>

          <p className="mb-3 text-sm text-gray-600">
            <strong className="font-medium">Polling relay (legacy):</strong> optional{' '}
            <code className="rounded bg-gray-100 px-1 text-xs">tools/print-relay.js</code> uses relay keys below. Do not
            run it at the same time as the WebSocket agent.
          </p>
          {newRelayKeyOnce && (
            <Alert variant="warning" className="mb-4">
              <p className="mb-2 text-sm font-medium">Save this key in the relay machine&apos;s .env as PRINT_RELAY_KEY</p>
              <p className="mb-2 break-all font-mono text-xs text-gray-800">{newRelayKeyOnce}</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  navigator.clipboard?.writeText(newRelayKeyOnce).then(() => {
                    setSuccess('Relay key copied');
                    setTimeout(() => setSuccess(''), 2000);
                  });
                }}
              >
                Copy key
              </Button>
              <p className="mt-2 text-xs text-gray-600">It won&apos;t be shown again. Revoke and create a new key if you lose it.</p>
            </Alert>
          )}
          <div className="mb-3 flex max-w-md flex-col gap-2 sm:flex-row sm:items-end">
            <Input
              label="Label (optional)"
              placeholder="Front counter PC"
              value={newRelayLabel}
              onChange={(e) => setNewRelayLabel(e.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              disabled={relayKeyBusy}
              loading={relayKeyBusy}
              onClick={() => {
                setError('');
                setRelayKeyBusy(true);
                axios
                  .post('/restaurants/me/print-relay-keys', {
                    label: newRelayLabel.trim() || undefined,
                  })
                  .then((res) => {
                    setNewRelayKeyOnce(res.data?.key || '');
                    setNewRelayLabel('');
                    loadPrintRelayKeys();
                  })
                  .catch((err) => setError(err.response?.data?.error || 'Could not create relay key'))
                  .finally(() => setRelayKeyBusy(false));
              }}
            >
              Generate relay key
            </Button>
          </div>
          <p className="mb-2 text-xs font-medium text-gray-700">Active keys</p>
          {relayKeysLoading ? (
            <p className="text-sm text-gray-500">Loading…</p>
          ) : relayKeys.length === 0 ? (
            <p className="text-sm text-gray-500">No keys yet. Generate one for each relay device or VM.</p>
          ) : (
            <ul className="space-y-2">
              {relayKeys.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-sm"
                >
                  <div>
                    <span className="font-mono text-xs text-gray-800">{row.keyPrefix}</span>
                    {row.label ? <span className="ml-2 text-gray-600">{row.label}</span> : null}
                    <p className="text-xs text-gray-500">
                      Last used:{' '}
                      {row.lastUsedAt ? new Date(row.lastUsedAt).toLocaleString() : '—'} · Created{' '}
                      {row.createdAt ? new Date(row.createdAt).toLocaleDateString() : '—'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-red-700 hover:bg-red-50"
                    onClick={() => {
                      if (
                        !window.confirm(
                          'Revoke this key? Relay agents using it will stop working until you set a new key.'
                        )
                      )
                        return;
                      setError('');
                      axios
                        .delete(`/restaurants/me/print-relay-keys/${row.id}`)
                        .then(() => {
                          loadPrintRelayKeys();
                          setNewRelayKeyOnce('');
                          setSuccess('Key revoked');
                          setTimeout(() => setSuccess(''), 2000);
                        })
                        .catch((err) => setError(err.response?.data?.error || 'Could not revoke'));
                    }}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <Card className="mb-6">
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Notifications</h2>
        <p className="mb-4 text-sm text-gray-500">
          Get notified when a new order arrives. Works best when the dashboard is added to your home screen.
        </p>
        {isPushSupported() ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              Permission: <span className="font-medium">{getNotificationPermission()}</span>
            </p>
            <Button
              variant="outline"
              onClick={async () => {
                setPushSubscribing(true);
                setError('');
                const result = await subscribeForNewOrderNotifications((path, data) => axios.post(path, data));
                if (result.ok) {
                  try {
                    localStorage.setItem(OWNER_PUSH_DEVICE_OK_KEY, '1');
                  } catch (_) {
                    /* ignore */
                  }
                  setSuccess('Notifications enabled! You\'ll get a push when new orders arrive.');
                  setTimeout(() => setSuccess(''), 4000);
                } else {
                  setError(result.error || 'Failed to enable');
                }
                setPushSubscribing(false);
              }}
              disabled={pushSubscribing || getNotificationPermission() === 'granted'}
              loading={pushSubscribing}
            >
              {getNotificationPermission() === 'granted' ? 'Notifications enabled' : 'Enable new order notifications'}
            </Button>
            <p className="text-xs text-gray-500">
              Add to home screen: Use your browser&apos;s &quot;Add to Home Screen&quot; or &quot;Install app&quot; option for reliable push when the app is in background.
            </p>
          </div>
        ) : (
          <p className="text-sm text-gray-500">
            Push notifications require HTTPS, a supported browser, and VAPID configuration. Contact support if you need help.
          </p>
        )}
      </Card>

      <Card>
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Active Sessions</h2>
        <p className="text-sm text-gray-500 mb-4">
          Devices currently logged into your restaurant dashboard. Remove any device you don't recognise.
        </p>
        <ActiveSessions />
      </Card>

      <Card>
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Current plan</h2>
        <p className="text-sm text-gray-500">
          {restaurant ? getSegmentPlanName(restaurant) : 'Unknown'}
          {restaurant?.plan?.isActive === false && ' (inactive)'}
        </p>
      </Card>
    </div>
  );
}
