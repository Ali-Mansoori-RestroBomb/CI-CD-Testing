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
import PrinterModeSelector from '../../components/owner/PrinterModeSelector.jsx';
import ChargesSettings from '../../components/owner/ChargesSettings.jsx';
import CategoryColorsSettings from '../../components/owner/CategoryColorsSettings.jsx';
import DiscountPresetsSettings from '../../components/owner/DiscountPresetsSettings.jsx';
import UpiQrSettings from '../../components/owner/UpiQrSettings.jsx';
import ReceiptDesigner from '../../components/owner/ReceiptDesigner.jsx';
import FastKeysSettings from '../../components/owner/FastKeysSettings.jsx';
import OperatingHoursSettings from '../../components/owner/OperatingHoursSettings.jsx';
import KotSettings from '../../components/owner/KotSettings.jsx';
import LoyaltySettings from '../../components/owner/LoyaltySettings.jsx';
import NotificationSettings from '../../components/owner/NotificationSettings.jsx';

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

  const [tableSessionIdleTimeoutMinutes, setTableSessionIdleTimeoutMinutes] = useState(
    restaurant?.settings?.tableSessionIdleTimeoutMinutes ?? 0
  );
  const [sessionIdleSaving, setSessionIdleSaving] = useState(false);
  const [fastPosCaptureCustomer, setFastPosCaptureCustomer] = useState(
    restaurant?.settings?.fastPos?.captureCustomer ?? true
  );
  const [fastPosShowImages, setFastPosShowImages] = useState(
    restaurant?.settings?.fastPos?.showImages ?? false
  );
  const [fastPosSaving, setFastPosSaving] = useState(false);
  const [menuItems, setMenuItems] = useState([]);
  const [pwaOrderApproval, setPwaOrderApproval] = useState(
    restaurant?.settings?.pwaOrderApproval ?? false
  );
  const [pwaOrderApprovalSaving, setPwaOrderApprovalSaving] = useState(false);

  // Zone pricing (AC markup)
  const [zonePricingAcEnabled, setZonePricingAcEnabled] = useState(
    !!restaurant?.settings?.zonePricing?.ac
  );
  const [zonePricingAcType, setZonePricingAcType] = useState(
    restaurant?.settings?.zonePricing?.ac?.type || 'percent'
  );
  const [zonePricingAcValue, setZonePricingAcValue] = useState(
    restaurant?.settings?.zonePricing?.ac?.value ?? ''
  );
  const [zonePricingSaving, setZonePricingSaving] = useState(false);

  useEffect(() => {
    if (hasPlanFeature(restaurant, 'fastPos') && restaurant?._id) {
      axios
        .get(`/restaurants/${restaurant._id}/menu/items`)
        .then((res) => setMenuItems(Array.isArray(res.data) ? res.data : (res.data?.menuItems ?? res.data?.items ?? [])))
        .catch(() => {});
    }
  }, [restaurant?._id]);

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
      setTableSessionIdleTimeoutMinutes(restaurant.settings.tableSessionIdleTimeoutMinutes ?? 0);
      setFastPosCaptureCustomer(restaurant.settings.fastPos?.captureCustomer ?? true);
      setFastPosShowImages(restaurant.settings.fastPos?.showImages ?? false);
      setPwaOrderApproval(restaurant.settings.pwaOrderApproval ?? false);
      setZonePricingAcEnabled(!!restaurant.settings.zonePricing?.ac);
      setZonePricingAcType(restaurant.settings.zonePricing?.ac?.type || 'percent');
      setZonePricingAcValue(restaurant.settings.zonePricing?.ac?.value ?? '');
    }
  }, [restaurant?.settings]);

  useEffect(() => {
    setLocationSet(!!restaurant?.location?.coordinates?.length);
  }, [restaurant?.location]);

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

      <Card className="mb-6">
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Operating hours</h2>
        <p className="mb-4 text-sm text-gray-500">
          Set your opening and closing times for each day of the week. These are displayed to customers and used in reports.
        </p>
        <OperatingHoursSettings
          settings={restaurant?.settings}
          onSave={async ({ operatingHours, businessDayStart }) => {
            setError('');
            setSaving(true);
            try {
              await axios.patch('/restaurants/me', {
                settings: { operatingHours, businessDayStart },
              });
              setSuccess('Operating hours saved');
              refetch();
              setTimeout(() => setSuccess(''), 2000);
            } catch (err) {
              setError(err.response?.data?.error || 'Failed to save');
            } finally {
              setSaving(false);
            }
          }}
        />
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

          <div className="space-y-3">
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={fastPosCaptureCustomer}
                disabled={fastPosSaving}
                onChange={(e) => {
                  const next = e.target.checked;
                  const prev = fastPosCaptureCustomer;
                  setFastPosCaptureCustomer(next);
                  setError('');
                  setFastPosSaving(true);
                  axios
                    .patch('/restaurants/me', {
                      settings: { fastPos: { captureCustomer: next, showImages: fastPosShowImages } },
                    })
                    .then(() => {
                      setSuccess('Fast POS settings saved');
                      refetch();
                      setTimeout(() => setSuccess(''), 2000);
                    })
                    .catch((err) => {
                      setFastPosCaptureCustomer(prev);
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

            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={fastPosShowImages}
                disabled={fastPosSaving}
                onChange={(e) => {
                  const next = e.target.checked;
                  const prev = fastPosShowImages;
                  setFastPosShowImages(next);
                  setError('');
                  setFastPosSaving(true);
                  axios
                    .patch('/restaurants/me', {
                      settings: { fastPos: { captureCustomer: fastPosCaptureCustomer, showImages: next } },
                    })
                    .then(() => {
                      setSuccess('Fast POS settings saved');
                      refetch();
                      setTimeout(() => setSuccess(''), 2000);
                    })
                    .catch((err) => {
                      setFastPosShowImages(prev);
                      setError(err.response?.data?.error || 'Failed to save');
                    })
                    .finally(() => setFastPosSaving(false));
                }}
              />
              <span>
                <span className="block text-sm font-medium text-gray-800">Show item images on tiles</span>
                <span className="block text-xs text-gray-500">
                  Adds a thumbnail to each menu tile. Best for visual menus; turn off for dense, text-only counters.
                </span>
              </span>
            </label>
          </div>
        </Card>
      )}

      {hasPlanFeature(restaurant, 'fastPos') && (
        <Card className="mb-6">
          <h2 className="mb-1 text-lg font-semibold text-gray-900">Fast POS settings</h2>
          <p className="mb-6 text-sm text-gray-500">
            Configure category colours, discounts, UPI, receipt design, and keyboard shortcuts for the Fast POS screen.
          </p>

          <div className="space-y-8">
            <div>
              <h3 className="mb-1 text-sm font-semibold text-gray-700">Category colours</h3>
              <p className="mb-3 text-xs text-gray-500">
                Pick a colour for each menu category to colour-code the Fast POS tiles.
              </p>
              <CategoryColorsSettings
                settings={restaurant?.settings}
                onSave={async ({ categoryColors }) => {
                  setError('');
                  setSaving(true);
                  try {
                    await axios.patch('/restaurants/me', { settings: { categoryColors } });
                    setSuccess('Category colours saved');
                    refetch();
                    setTimeout(() => setSuccess(''), 2000);
                  } catch (err) {
                    setError(err.response?.data?.error || 'Failed to save');
                  } finally {
                    setSaving(false);
                  }
                }}
              />
            </div>

            <div className="border-t border-gray-100 pt-6">
              <h3 className="mb-1 text-sm font-semibold text-gray-700">Discount presets</h3>
              <p className="mb-3 text-xs text-gray-500">
                Define discount templates that staff can apply at checkout with one tap.
              </p>
              <DiscountPresetsSettings
                settings={restaurant?.settings}
                onSave={async ({ discounts }) => {
                  setError('');
                  setSaving(true);
                  try {
                    await axios.patch('/restaurants/me', { settings: { discounts } });
                    setSuccess('Discount presets saved');
                    refetch();
                    setTimeout(() => setSuccess(''), 2000);
                  } catch (err) {
                    setError(err.response?.data?.error || 'Failed to save');
                  } finally {
                    setSaving(false);
                  }
                }}
              />
            </div>

            <div className="border-t border-gray-100 pt-6">
              <h3 className="mb-1 text-sm font-semibold text-gray-700">UPI payment</h3>
              <p className="mb-3 text-xs text-gray-500">
                Your UPI ID and QR image for printed receipts and tap-to-pay links.
              </p>
              <UpiQrSettings
                restaurant={restaurant}
                onSave={async ({ paymentConfig }) => {
                  setError('');
                  setSaving(true);
                  try {
                    await axios.patch('/restaurants/me', { paymentConfig });
                    setSuccess('UPI settings saved');
                    refetch();
                    setTimeout(() => setSuccess(''), 2000);
                  } catch (err) {
                    setError(err.response?.data?.error || 'Failed to save');
                  } finally {
                    setSaving(false);
                  }
                }}
              />
            </div>

            <div className="border-t border-gray-100 pt-6">
              <h3 className="mb-1 text-sm font-semibold text-gray-700">Receipt designer</h3>
              <p className="mb-3 text-xs text-gray-500">
                Control what appears on printed bills and preview the layout live.
              </p>
              <ReceiptDesigner
                settings={restaurant?.settings}
                restaurant={restaurant}
                onSave={async ({ settings: billSettings }) => {
                  setError('');
                  setSaving(true);
                  try {
                    await axios.patch('/restaurants/me', { settings: billSettings });
                    setSuccess('Receipt layout saved');
                    refetch();
                    setTimeout(() => setSuccess(''), 2000);
                  } catch (err) {
                    setError(err.response?.data?.error || 'Failed to save');
                  } finally {
                    setSaving(false);
                  }
                }}
              />
            </div>

            <div className="border-t border-gray-100 pt-6">
              <h3 className="mb-1 text-sm font-semibold text-gray-700">Keyboard shortcuts</h3>
              <p className="mb-3 text-xs text-gray-500">
                Assign a single key to items so staff can add them to the cart without touching the screen.
              </p>
              <FastKeysSettings
                settings={restaurant?.settings}
                menuItems={menuItems}
                onSave={async ({ fastKeys }) => {
                  setError('');
                  setSaving(true);
                  try {
                    await axios.patch('/restaurants/me', { settings: { fastKeys } });
                    setSuccess('Keyboard shortcuts saved');
                    refetch();
                    setTimeout(() => setSuccess(''), 2000);
                  } catch (err) {
                    setError(err.response?.data?.error || 'Failed to save');
                  } finally {
                    setSaving(false);
                  }
                }}
              />
            </div>
          </div>
        </Card>
      )}

      <Card className="mb-6">
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Charges &amp; bill layout</h2>
        <p className="mb-4 text-sm text-gray-500">
          Define preset charges (packaging, service, etc.) and control what appears on printed bills.
        </p>
        <ChargesSettings
          settings={restaurant?.settings}
          onSave={async ({ charges, billLayout }) => {
            setError('');
            setSaving(true);
            try {
              await axios.patch('/restaurants/me', {
                settings: { charges, billLayout },
              });
              setSuccess('Charges and bill layout saved');
              refetch();
              setTimeout(() => setSuccess(''), 2000);
            } catch (err) {
              setError(err.response?.data?.error || 'Failed to save');
            } finally {
              setSaving(false);
            }
          }}
        />
      </Card>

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

          {/* PWA order approval toggle */}
          <label className="mb-6 flex cursor-pointer items-start gap-3 rounded-lg border border-orange-200 bg-orange-50 p-4">
            <div className="relative mt-0.5 shrink-0">
              <input
                type="checkbox"
                className="sr-only"
                id="pwa-order-approval"
                checked={pwaOrderApproval}
                disabled={pwaOrderApprovalSaving}
                onChange={(e) => {
                  const next = e.target.checked;
                  const prev = pwaOrderApproval;
                  setPwaOrderApproval(next);
                  setError('');
                  setPwaOrderApprovalSaving(true);
                  axios
                    .patch('/restaurants/me', { settings: { pwaOrderApproval: next } })
                    .then(() => {
                      setSuccess('Order approval setting saved');
                      refetch();
                      setTimeout(() => setSuccess(''), 2000);
                    })
                    .catch((err) => {
                      setPwaOrderApproval(prev);
                      setError(err.response?.data?.error || 'Failed to save');
                    })
                    .finally(() => setPwaOrderApprovalSaving(false));
                }}
              />
              {/* custom toggle pill */}
              <div
                aria-hidden="true"
                className={`h-5 w-9 rounded-full transition-colors duration-200 ${pwaOrderApproval ? 'bg-orange-500' : 'bg-gray-300'}`}
              />
              <div
                aria-hidden="true"
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${pwaOrderApproval ? 'translate-x-4' : 'translate-x-0'}`}
              />
            </div>
            <span>
              <span className="block text-sm font-medium text-gray-800">Require approval for customer orders</span>
              <span className="block text-xs text-gray-500">
                Dine-in QR orders wait for you to Accept/Reject before they reach the kitchen.
              </span>
            </span>
          </label>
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

      <Card title="Printer & Agent" className="mb-6">
        <PrinterModeSelector restaurant={restaurant} onSettingsSaved={refetch} />

        {/* KOT — Kitchen Order Tickets */}
        <div className="mt-6 border-t border-gray-200 pt-4">
          <KotSettings restaurant={restaurant} onSettingsSaved={refetch} />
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

      <Card className="mb-6">
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Notification sounds</h2>
        <p className="mb-4 text-sm text-gray-500">
          Configure which events play a sound, the tone, volume, and optional re-alert interval. Changes take effect immediately in this browser.
        </p>
        <NotificationSettings restaurantId={restaurant?._id} />
      </Card>

      <Card>
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Active Sessions</h2>
        <p className="text-sm text-gray-500 mb-4">
          Devices currently logged into your restaurant dashboard. Remove any device you don't recognise.
        </p>
        <ActiveSessions />
      </Card>

      <Card className="mb-6">
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Loyalty program</h2>
        <p className="mb-4 text-sm text-gray-500">
          Reward repeat customers with points they can redeem for discounts.
        </p>
        <LoyaltySettings
          restaurant={restaurant}
          onSave={async ({ loyalty }) => {
            setError('');
            setSaving(true);
            try {
              await axios.patch('/restaurants/me', { settings: { loyalty } });
              setSuccess('Loyalty settings saved');
              refetch();
              setTimeout(() => setSuccess(''), 2000);
            } catch (err) {
              setError(err.response?.data?.error || 'Failed to save loyalty settings');
            } finally {
              setSaving(false);
            }
          }}
        />
      </Card>

      <Card className="mb-6">
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Zone pricing (AC markup)</h2>
        <p className="mb-4 text-sm text-gray-500">
          Add an AC surcharge on all dine-in AC table orders for items set to{' '}
          <strong>Auto</strong> AC pricing. Applies on top of the base price.
        </p>

        <label className="mb-4 flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            aria-label="Enable AC markup"
            checked={zonePricingAcEnabled}
            onChange={(e) => setZonePricingAcEnabled(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-gray-300"
          />
          <span className="text-sm font-medium text-gray-800">Enable AC markup</span>
        </label>

        {zonePricingAcEnabled && (
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div>
              <p className="mb-1 text-xs font-medium text-gray-600">Type</p>
              <div
                className="flex overflow-hidden rounded-lg border border-gray-300 bg-white text-sm"
                role="group"
                aria-label="AC markup type"
              >
                {[['percent', '% Percent'], ['flat', '₹ Flat']].map(([t, tlabel], idx) => (
                  <button
                    key={t}
                    type="button"
                    aria-label={t === 'percent' ? 'Percent markup' : 'Flat markup'}
                    aria-pressed={zonePricingAcType === t}
                    onClick={() => setZonePricingAcType(t)}
                    className={`px-3 py-2 font-medium transition-colors ${
                      zonePricingAcType === t
                        ? 'bg-primary-500 text-white'
                        : 'text-gray-600 hover:bg-primary-50 hover:text-primary-700'
                    }${idx > 0 ? ' border-l border-gray-300' : ''}`}
                  >
                    {tlabel}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-600" htmlFor="zone-ac-value">
                {zonePricingAcType === 'percent' ? 'Markup (%)' : 'Extra charge (₹)'}
              </label>
              <input
                id="zone-ac-value"
                type="number"
                min="0"
                step={zonePricingAcType === 'percent' ? '0.5' : '1'}
                aria-label="AC markup value"
                value={zonePricingAcValue}
                onChange={(e) => setZonePricingAcValue(e.target.value)}
                className="w-24 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
              />
            </div>
          </div>
        )}

        {zonePricingAcEnabled && (
          <p className="mb-4 text-xs text-gray-500">
            Example: a ₹200 dish at an AC table →{' '}
            {zonePricingAcType === 'percent'
              ? `₹${Math.round(200 * (1 + (Number(zonePricingAcValue) || 0) / 100))}`
              : `₹${200 + (Number(zonePricingAcValue) || 0)}`}
          </p>
        )}

        <Button
          onClick={() => {
            setError('');
            setZonePricingSaving(true);
            const ac = zonePricingAcEnabled
              ? { type: zonePricingAcType, value: Number(zonePricingAcValue) || 0 }
              : null;
            axios
              .patch('/restaurants/me', {
                settings: { zonePricing: { ac } },
              })
              .then(() => {
                setSuccess('AC markup saved');
                refetch();
                setTimeout(() => setSuccess(''), 2000);
              })
              .catch((err) => setError(err.response?.data?.error || 'Failed to save'))
              .finally(() => setZonePricingSaving(false));
          }}
          disabled={zonePricingSaving}
          loading={zonePricingSaving}
        >
          Save AC markup
        </Button>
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
