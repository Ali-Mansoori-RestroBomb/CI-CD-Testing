import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Input from '../../components/ui/Input.jsx';
import Button from '../../components/ui/Button.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { getTableLimit } from '../../config/plans.js';
import PairNewDeviceModal from '../../components/owner/PairNewDeviceModal.jsx';

const STEPS_DEFAULT = ['Restaurant details', 'Tables', 'Printer', 'Download QR'];
const STEPS_CAFE = ['Your cafe', 'Ordering spots', 'Printer', 'Download QR', 'Try it yourself'];
const STEPS_CLOUD_KITCHEN = ['Your kitchen', 'Delivery settings', 'Printer', 'Your ordering link', 'Try it yourself'];
/** Same flow as cafe (counter + spots, printer, QR, trial) — labels tuned for fast food / counter. */
const STEPS_QSR = ['Your QSR', 'Ordering spots', 'Printer', 'Download QR', 'Try it yourself'];

export default function OnboardingWizard() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [step, setStep] = useState(0);
  const [restaurant, setRestaurant] = useState(null);
  const [tables, setTables] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [segment, setSegment] = useState('');
  const [form, setForm] = useState({
    name: '',
    slug: '',
    city: '',
    address: '',
    addressLine2: '',
    state: '',
    stateCode: '',
    pincode: '',
    gstin: '',
    legalName: '',
    gstRatePercent: '',
    businessDayStart: '00:00',
  });
  const [tableInput, setTableInput] = useState({ count: 5, defaultIsAc: false, defaultCapacity: 4 });
  const [previousSystem, setPreviousSystem] = useState('');
  const [printer, setPrinter] = useState({ printerType: 'none' });
  const [pairOpen, setPairOpen] = useState(false);
  const [testPrintMessage, setTestPrintMessage] = useState('');
  const [deliverySettings, setDeliverySettings] = useState({
    deliveryCharge: 0,
    deliveryRadius: 5,
    minOrderValue: 0,
    deliveryBufferMinutes: 20,
  });
  const [tableImportFile, setTableImportFile] = useState(null);
  const [tableImporting, setTableImporting] = useState(false);
  const [tableImportError, setTableImportError] = useState('');
  const [tableImportSuccess, setTableImportSuccess] = useState('');
  const [locationPinCode, setLocationPinCode] = useState('');
  const [locationAddress, setLocationAddress] = useState('');
  const [settingLocationFromPin, setSettingLocationFromPin] = useState(false);
  const tableCsvInputRef = useRef(null);

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get('/restaurants/me')
      .then(({ data }) => {
        setRestaurant(data);
        setSegment(data.segment || '');
        setForm({
          name: data.name || '',
          slug: data.slug || '',
          city: data.city || '',
          address: data.address || '',
          addressLine2: data.addressLine2 || '',
          state: data.state || '',
          stateCode: data.stateCode || '',
          pincode: data.pincode || '',
          gstin: data.gstin || '',
          legalName: data.legalName || '',
          gstRatePercent: data.settings?.gstRatePercent ?? '',
          businessDayStart: data.settings?.businessDayStart || '00:00',
        });
        setPrinter({
          printerType: data.settings?.printerType || 'none',
        });
        setPreviousSystem(data.settings?.previousSystem || '');
        setDeliverySettings({
          deliveryCharge: data.settings?.deliveryCharge ?? 0,
          deliveryRadius: data.settings?.deliveryRadius ?? 5,
          minOrderValue: data.settings?.minOrderValue ?? 0,
          deliveryBufferMinutes: data.settings?.deliveryBufferMinutes ?? 20,
        });
      })
      .catch(() => setError('Failed to load restaurant'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => {
    if (step !== 1 || !restaurantId || segment === 'cloud_kitchen') return;
    axios
      .get(`/restaurants/${restaurantId}/tables`)
      .then(({ data }) => setTables(data))
      .catch(() => setError('Failed to load tables'));
  }, [step, restaurantId, segment]);

  const handleSaveDetails = (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    const { gstRatePercent, businessDayStart, ...rest } = form;
    const payload = { ...rest };
    if (
      segment &&
      ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel', 'other'].includes(segment)
    ) {
      payload.segment = segment;
    }
    payload.settings = { previousSystem: previousSystem || null };
    if (segment === 'cafe' || segment === 'qsr') {
      payload.settings.takeawayEnabled = true;
    }
    if (segment === 'cloud_kitchen') {
      payload.settings.deliveryEnabled = true;
    }
    if (gstRatePercent !== '' && gstRatePercent != null) {
      const num = Number(gstRatePercent);
      if (Number.isFinite(num)) payload.settings.gstRatePercent = num;
    }
    // Business-day start: when the daily Order # resets. Set it up front so late-night
    // venues don't split their night across two days (default 00:00 = midnight).
    if (businessDayStart) payload.settings.businessDayStart = businessDayStart;
    axios
      .patch('/restaurants/me', payload)
      .then(({ data }) => {
        setRestaurant(data);
        setStep(1);
      })
      .catch((err) => setError(err.response?.data?.error || 'Save failed'))
      .finally(() => setSaving(false));
  };

  const handleSaveDeliverySettings = (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    axios
      .patch('/restaurants/me', {
        settings: {
          deliveryEnabled: true,
          deliveryCharge: Number(deliverySettings.deliveryCharge) || 0,
          deliveryRadius: Math.max(1, Math.min(50, Number(deliverySettings.deliveryRadius) || 5)),
          minOrderValue: Math.max(0, Number(deliverySettings.minOrderValue) || 0),
          deliveryBufferMinutes: Math.max(5, Math.min(60, Number(deliverySettings.deliveryBufferMinutes) || 20)),
        },
      })
      .then(({ data }) => {
        setRestaurant(data);
        setStep(2);
      })
      .catch((err) => setError(err.response?.data?.error || 'Save failed'))
      .finally(() => setSaving(false));
  };

  const handleAddCounterTable = () => {
    setError('');
    setSaving(true);
    axios
      .post(`/restaurants/${restaurantId}/tables/bulk`, { tableType: 'counter', count: 1 })
      .then(({ data }) => {
        setTables((prev) => [...prev, ...data].sort((a, b) => (a.tableNumber ?? 0) - (b.tableNumber ?? 0)));
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to add counter'))
      .finally(() => setSaving(false));
  };

  const handleAddTables = (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    const count = Number(tableInput.count) || 0;
    if (count < 1 || count > 100) {
      setError('Count between 1 and 100');
      setSaving(false);
      return;
    }
    axios
      .post(`/restaurants/${restaurantId}/tables/bulk`, {
        count,
        isAc: tableInput.defaultIsAc === true,
        capacity: Math.max(1, Math.min(99, Number(tableInput.defaultCapacity) || 4)),
      })
      .then(({ data }) => {
        setTables((prev) => [...prev, ...data].sort((a, b) => a.tableNumber - b.tableNumber));
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to add tables'))
      .finally(() => setSaving(false));
  };

  const handleDownloadTableTemplate = () => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/tables/csv-template`, { responseType: 'blob' })
      .then(({ data }) => {
        const url = URL.createObjectURL(data);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'tables-import-template.csv';
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch(() => setError('Failed to download template'));
  };

  const handleTableImportSubmit = () => {
    if (!restaurantId || !tableImportFile) {
      setTableImportError('Select a CSV file');
      return;
    }
    setTableImportError('');
    setTableImportSuccess('');
    setTableImporting(true);
    const reader = new FileReader();
    reader.onload = () => {
      axios
        .post(`/restaurants/${restaurantId}/tables/import-csv`, { csv: reader.result })
        .then(({ data }) => {
          setTableImportSuccess(`${data.created ?? 0} table(s) created.`);
          setTableImportFile(null);
          if (tableCsvInputRef.current) tableCsvInputRef.current.value = '';
          return axios.get(`/restaurants/${restaurantId}/tables`);
        })
        .then(({ data }) => setTables(data.sort((a, b) => a.tableNumber - b.tableNumber)))
        .catch((err) => setTableImportError(err.response?.data?.error || 'Import failed'))
        .finally(() => setTableImporting(false));
    };
    reader.readAsText(tableImportFile);
  };

  const handleDownloadPdf = () => {
    setError('');
    const url = `${import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1'}/restaurants/${restaurantId}/tables/qr-pdf`;
    fetch(url, { credentials: 'include' })
      .then((res) => {
        if (!res.ok) throw new Error('No tables or failed to generate PDF');
        return res.blob();
      })
      .then((blob) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `restrobomb-qr-${restaurant?.name || 'tables'}.pdf`;
        a.click();
        URL.revokeObjectURL(a.href);
      })
      .catch((err) => setError(err.message));
  };

  const handleSavePrinter = (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    axios
      .patch('/restaurants/me', {
        settings: { printerType: printer.printerType },
      })
      .then(({ data }) => {
        setRestaurant(data);
      })
      .catch((err) => setError(err.response?.data?.error || 'Save failed'))
      .finally(() => setSaving(false));
  };

  const handleTestPrint = () => {
    setError('');
    setTestPrintMessage('');
    axios
      .post('/restaurants/me/settings/test-print')
      .then(() => {
        setTestPrintMessage('Test print requested.');
        setTimeout(() => setTestPrintMessage(''), 3000);
      })
      .catch((err) => setError(err.response?.data?.error || 'Test print failed'));
  };

  const handleFinish = () => {
    if (segment === 'cloud_kitchen') {
      const slug = (restaurant?.slug ?? form?.slug ?? '').trim();
      if (!slug) {
        setError('Please set your ordering link slug in "Your kitchen" before finishing. Go back and add a unique URL slug (e.g. my-kitchen).');
        return;
      }
    }
    navigate('/dashboard', { replace: true });
  };

  if (loading && step === 0) {
    return (
      <div className="mx-auto max-w-xl space-y-6 p-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  const isCafe = segment === 'cafe';
  const isCloudKitchen = segment === 'cloud_kitchen';
  const isQsr = segment === 'qsr';
  const STEPS = isCloudKitchen ? STEPS_CLOUD_KITCHEN : isCafe ? STEPS_CAFE : isQsr ? STEPS_QSR : STEPS_DEFAULT;

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-1 text-2xl font-bold text-gray-900">
        {isCloudKitchen ? 'Set up your cloud kitchen' : isCafe ? 'Set up your cafe' : isQsr ? 'Set up your QSR' : 'Setup'}
      </h1>
      <p className="mb-8 text-sm text-gray-500">
        Step {step + 1} of {STEPS.length}: {STEPS[step]}
      </p>

      <div className="mb-8 flex items-center gap-0">
        {STEPS.map((_, i) => (
          <div key={i} className="flex flex-1 items-center">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 text-sm font-semibold transition duration-200 ${
                i < step
                  ? 'border-primary-500 bg-primary-500 text-white'
                  : i === step
                    ? 'border-primary-500 bg-white text-primary-600'
                    : 'border-gray-200 bg-white text-gray-400'
              }`}
              aria-hidden
            >
              {i < step ? '✓' : i + 1}
            </div>
            {i < STEPS.length - 1 && (
              <div
                className={`h-0.5 flex-1 ${i < step ? 'bg-primary-500' : 'bg-gray-200'}`}
                aria-hidden
              />
            )}
          </div>
        ))}
      </div>

      {error && (
        <Alert variant="error" className="mb-4">
          {error}
        </Alert>
      )}

      {step === 0 && (
        <Card>
          <form onSubmit={handleSaveDetails} className="space-y-4">
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-700">What best describes your place?</label>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[
                  { value: 'cafe', label: 'Cafe', desc: 'Counter service, simple menu', emoji: '☕' },
                  { value: 'qsr', label: 'QSR / Fast food', desc: 'Counter, kiosk, tokens & combos', emoji: '🍔' },
                  { value: 'cloud_kitchen', label: 'Cloud Kitchen', desc: 'Delivery only, no tables', emoji: '🏠' },
                  { value: 'restro', label: 'Restaurant', desc: 'Full table service, multi-course', emoji: '🍽️' },
                  { value: 'restro_hotel', label: 'Restaurant + Hotel', desc: 'Hotel dining + rooms', emoji: '🏨' },
                  { value: 'bar_restro', label: 'Bar + Restaurant', desc: 'Bar and food', emoji: '🍺' },
                  { value: 'other', label: 'Other', desc: 'Custom setup', emoji: '📦' },
                ].map(({ value, label, desc, emoji }) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setSegment(value)}
                    className={`rounded-xl border-2 p-3 text-left transition ${
                      segment === value ? 'border-primary-500 bg-primary-50' : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <span className="text-xl">{emoji}</span>
                    <p className="mt-1 font-medium text-gray-900">{label}</p>
                    <p className="text-xs text-gray-500">{desc}</p>
                  </button>
                ))}
              </div>
            </div>
            <Input
              label={
                isCloudKitchen ? 'Kitchen name' : isCafe ? 'Cafe name' : isQsr ? 'Outlet name' : 'Restaurant name'
              }
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            />
            <div>
              <Input
                label="Ordering link subdomain (slug)"
                value={form.slug}
                onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value.replace(/\s/g, '-').toLowerCase() }))}
                placeholder="e.g. joes-pizza"
              />
              <p className="mt-1 text-xs text-gray-500">
                {isCloudKitchen
                  ? `Your ordering link: https://order.restrobomb.com/order/${form.slug || 'your-slug'} — use only letters, numbers, hyphens`
                  : `Table QR codes will open: https://${form.slug || 'your-slug'}.restrobomb.com — use only letters, numbers, hyphens`}
              </p>
            </div>
            <Input
              label="City"
              value={form.city}
              onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))}
            />
            <Input
              label="Address"
              value={form.address}
              onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
            />
            <Input
              label="Address line 2 (optional)"
              value={form.addressLine2}
              onChange={(e) => setForm((p) => ({ ...p, addressLine2: e.target.value }))}
            />
            <Input
              label="State"
              value={form.state}
              onChange={(e) => setForm((p) => ({ ...p, state: e.target.value }))}
              placeholder="e.g. Maharashtra"
            />
            <Input
              label="State code (optional)"
              value={form.stateCode}
              onChange={(e) => setForm((p) => ({ ...p, stateCode: e.target.value }))}
              placeholder="e.g. 27"
            />
            <Input
              label="Pincode"
              value={form.pincode}
              onChange={(e) => setForm((p) => ({ ...p, pincode: e.target.value }))}
            />
            <Input
              label="GSTIN (optional)"
              value={form.gstin}
              onChange={(e) => setForm((p) => ({ ...p, gstin: e.target.value }))}
              placeholder="e.g. 27AABCU9603R1ZM"
            />
            <Input
              label="Legal name (optional, for invoice)"
              value={form.legalName}
              onChange={(e) => setForm((p) => ({ ...p, legalName: e.target.value }))}
            />
            <Input
              type="number"
              min={0}
              max={100}
              step={0.5}
              label="GST % (optional, e.g. 5 for 5%)"
              value={form.gstRatePercent}
              onChange={(e) => setForm((p) => ({ ...p, gstRatePercent: e.target.value }))}
              placeholder="5"
            />
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700" htmlFor="onboarding-business-day-start">
                Business day starts at
              </label>
              <input
                id="onboarding-business-day-start"
                type="time"
                value={form.businessDayStart}
                onChange={(e) => setForm((p) => ({ ...p, businessDayStart: e.target.value || '00:00' }))}
                className="w-40 rounded border border-gray-200 px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-gray-500">
                When your daily Order # resets to 1. Keep 00:00 for a daytime venue; set it to your opening time
                (e.g. 17:00) if you stay open past midnight, so a night's orders count as one day.
              </p>
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-700">Are you switching from another system?</label>
              <div className="flex flex-wrap gap-2">
                {[
                  { value: 'none', label: 'None' },
                  { value: 'petpooja', label: 'Petpooja' },
                  { value: 'posist', label: 'POSist' },
                  { value: 'dotpe', label: 'DotPe' },
                  { value: 'zomato', label: 'Zomato' },
                  { value: 'excel', label: 'Excel/Sheets' },
                ].map(({ value, label }) => (
                  <label key={value} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-2 text-sm hover:bg-gray-50">
                    <input
                      type="radio"
                      name="previousSystem"
                      checked={previousSystem === value}
                      onChange={() => setPreviousSystem(value)}
                      className="rounded border-gray-300"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={saving} loading={saving}>
                Save and continue
              </Button>
            </div>
          </form>
        </Card>
      )}

      {step === 1 && isCloudKitchen && (
        <Card>
          <p className="mb-4 text-sm text-gray-600">Configure delivery for your cloud kitchen. Set your location for accurate radius checks.</p>
          <div className="mb-4">
            <label className="mb-2 block text-sm font-medium text-gray-700">Kitchen location</label>
            {restaurant?.location?.coordinates?.length >= 2 && (
              <p className="mb-2 text-sm text-green-700">
                {restaurant?.settings?.kitchenLocationArea
                  ? `Location set: ${restaurant.settings.kitchenLocationArea}`
                  : 'Location set for radius checks'}
              </p>
            )}
            <p className="mb-2 text-xs text-gray-500">Required for radius-based delivery checks. Set this while at your kitchen.</p>
            <div className="flex flex-wrap gap-2 items-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (!navigator?.geolocation) return;
                  navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      axios.patch('/restaurants/me', {
                        location: { type: 'Point', coordinates: [pos.coords.longitude, pos.coords.latitude] },
                      }).then(() => setRestaurant((r) => r ? { ...r, location: { type: 'Point', coordinates: [pos.coords.longitude, pos.coords.latitude] } } : null)).catch(() => setError('Could not save location'));
                    },
                    () => setError('Could not get location')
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
                  type="button"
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
                      setRestaurant((r) => r ? { ...r, location: { type: 'Point', coordinates: [lng, lat] }, settings: { ...r.settings, kitchenLocationArea: data.area || '' } } : null);
                      setError('');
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
          <form onSubmit={handleSaveDeliverySettings} className="space-y-4">
            <Input
              type="number"
              min={0}
              label="Delivery charge (₹)"
              value={deliverySettings.deliveryCharge}
              onChange={(e) => setDeliverySettings((p) => ({ ...p, deliveryCharge: e.target.value }))}
              placeholder="0"
            />
            <Input
              type="number"
              min={1}
              max={50}
              label="Delivery radius (km)"
              value={deliverySettings.deliveryRadius}
              onChange={(e) => setDeliverySettings((p) => ({ ...p, deliveryRadius: e.target.value }))}
              placeholder="5"
            />
            <Input
              type="number"
              min={0}
              label="Minimum order (₹)"
              value={deliverySettings.minOrderValue}
              onChange={(e) => setDeliverySettings((p) => ({ ...p, minOrderValue: e.target.value }))}
              placeholder="0"
            />
            <Input
              type="number"
              min={5}
              max={60}
              label="Delivery buffer (min) — added to prep time for ETA"
              value={deliverySettings.deliveryBufferMinutes}
              onChange={(e) => setDeliverySettings((p) => ({ ...p, deliveryBufferMinutes: e.target.value }))}
            />
            <Button type="submit" disabled={saving} loading={saving}>
              Save and continue
            </Button>
          </form>
        </Card>
      )}

      {step === 1 && !isCloudKitchen && (
        <Card>
          {(segment === 'cafe' || segment === 'qsr') && (
            <div className="mb-6 space-y-3">
              <p className="text-sm font-medium text-gray-700">Ordering points</p>
              <div className="flex flex-wrap gap-3">
                {!tables.some((t) => t.tableType === 'counter') && (
                  <Button type="button" onClick={handleAddCounterTable} disabled={saving} loading={saving}>
                    Add Counter QR
                  </Button>
                )}
                <p className="text-xs text-gray-500">
                  {tables.some((t) => t.tableType === 'counter') ? 'Counter QR added. One QR for the whole counter.' : 'One QR for the entire counter — customers order and get a token number.'}
                </p>
              </div>
              <p className="text-sm text-gray-500">
                Or add numbered spots (for {segment === 'qsr' ? 'tables or pickup spots' : 'cafes with reserved spots'}):
              </p>
            </div>
          )}
          <form onSubmit={handleAddTables} className="space-y-4">
            <Input
              type="number"
              min={1}
              max={100}
              label={segment === 'cafe' || segment === 'qsr' ? 'How many spots?' : 'How many tables do you have?'}
              value={tableInput.count}
              onChange={(e) => setTableInput((p) => ({ ...p, count: e.target.value }))}
            />
            <p className="text-sm text-gray-500">
              We&apos;ll create that many {segment === 'cafe' || segment === 'qsr' ? 'spots' : 'tables'}; you can edit
              labels and capacity below.
            </p>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">New tables are</label>
              <div className="flex gap-4">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="defaultIsAc"
                    checked={tableInput.defaultIsAc === false}
                    onChange={() => setTableInput((p) => ({ ...p, defaultIsAc: false }))}
                    className="rounded border-gray-300"
                  />
                  Non-AC
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="defaultIsAc"
                    checked={tableInput.defaultIsAc === true}
                    onChange={() => setTableInput((p) => ({ ...p, defaultIsAc: true }))}
                    className="rounded border-gray-300"
                  />
                  AC
                </label>
              </div>
              <p className="mt-1 text-xs text-gray-500">Guests scanning this table&apos;s QR will see AC or Non-AC menu prices.</p>
            </div>
            <Input
              type="number"
              min={1}
              max={99}
              label="Default seating capacity per table"
              value={tableInput.defaultCapacity}
              onChange={(e) => setTableInput((p) => ({ ...p, defaultCapacity: e.target.value }))}
            />
            {(() => {
              const tableLimit = getTableLimit(restaurant);
              const atLimit = tableLimit != null && tables.length >= tableLimit;
              return (
                <>
                  <Button type="submit" disabled={saving || atLimit} loading={saving}>
                    {segment === 'cafe' || segment === 'qsr' ? 'Add spots' : 'Add tables'}
                  </Button>
                  {atLimit && (
                    <p className="mt-2 text-sm text-amber-700">
                      Starter plan: max {tableLimit} tables. Upgrade for unlimited.
                    </p>
                  )}
                </>
              );
            })()}
          </form>
          <div className="mt-6 border-t border-gray-200 pt-6">
            <p className="mb-2 text-sm font-medium text-gray-700">Or import from CSV</p>
            <p className="mb-3 text-xs text-gray-500">Already have a list? Download the template, fill table number, label, capacity, AC (yes/no), then upload.</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={handleDownloadTableTemplate}>
                Download template
              </Button>
              <input
                ref={tableCsvInputRef}
                type="file"
                accept=".csv,text/csv,text/plain"
                onChange={(e) => { setTableImportFile(e.target.files?.[0] || null); setTableImportError(''); setTableImportSuccess(''); }}
                className="hidden"
              />
              <Button type="button" variant="secondary" size="sm" onClick={() => tableCsvInputRef.current?.click()}>
                {tableImportFile ? tableImportFile.name : 'Choose CSV'}
              </Button>
              <Button type="button" size="sm" disabled={!tableImportFile || tableImporting} loading={tableImporting} onClick={handleTableImportSubmit}>
                Import tables
              </Button>
            </div>
            {tableImportError && <p className="mt-2 text-sm text-red-600">{tableImportError}</p>}
            {tableImportSuccess && <p className="mt-2 text-sm text-green-600">{tableImportSuccess}</p>}
          </div>
          {tables.length > 0 && (
            <div className="mt-6">
              <p className="mb-3 text-sm font-medium text-gray-700">
                {segment === 'cafe' || segment === 'qsr'
                  ? 'Your ordering points'
                  : 'Your tables — set AC and seating capacity per table'}
              </p>
              <ul className="space-y-2">
                {tables.map((t) => (
                  <li
                    key={t._id}
                    className="flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-surface-50 px-3 py-2"
                  >
                    <span className="font-medium text-gray-900">{t.tableType === 'counter' ? (t.label || 'Counter') : `Table ${t.tableNumber}`}</span>
                    {t.tableType === 'counter' ? (
                      <span className="text-xs text-gray-500">Counter pickup — one QR</span>
                    ) : (
                      <>
                    <div className="flex items-center gap-2">
                      <label className="text-sm text-gray-600">Seats:</label>
                      <select
                        value={t.capacity ?? 4}
                        onChange={(e) => {
                          const cap = Math.max(1, Math.min(99, Number(e.target.value) || 4));
                          axios.patch(`/restaurants/${restaurantId}/tables/${t._id}`, { capacity: cap }).then(({ data }) => {
                            setTables((prev) => prev.map((x) => (x._id === data._id ? data : x)));
                          });
                        }}
                        className="rounded border border-gray-300 px-2 py-1 text-sm"
                      >
                        {[2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
                          <option key={n} value={n}>{n}</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1.5 text-sm">
                        <input
                          type="radio"
                          name={`ac-${t._id}`}
                          checked={t.isAc !== true}
                          onChange={() => {
                            axios.patch(`/restaurants/${restaurantId}/tables/${t._id}`, { isAc: false }).then(({ data }) => {
                              setTables((prev) => prev.map((x) => (x._id === data._id ? data : x)));
                            });
                          }}
                          className="rounded border-gray-300"
                        />
                        Non-AC
                      </label>
                      <label className="flex items-center gap-1.5 text-sm">
                        <input
                          type="radio"
                          name={`ac-${t._id}`}
                          checked={t.isAc === true}
                          onChange={() => {
                            axios.patch(`/restaurants/${restaurantId}/tables/${t._id}`, { isAc: true }).then(({ data }) => {
                              setTables((prev) => prev.map((x) => (x._id === data._id ? data : x)));
                            });
                          }}
                          className="rounded border-gray-300"
                        />
                        AC
                      </label>
                    </div>
                  </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Button type="button" variant="secondary" className="mt-4" onClick={() => setStep(2)}>
            Next: Printer
          </Button>
        </Card>
      )}

      {step === 2 && (
        <Card>
          <form onSubmit={handleSavePrinter} className="space-y-4">
            <div>
              <h3 className="text-lg font-semibold mb-1">Set up printing</h3>
              <p className="text-sm text-gray-600 mb-3">
                Pair a printer device now — the print-agent app (Windows EXE or Android APK) on your counter device
                will print KOTs and bills silently as orders come in. You can pair more devices later from Settings.
              </p>
            </div>

            <div className="space-y-2">
              {[
                { value: 'agent', label: 'Agent (recommended)', desc: 'Silent background printing via the EXE / APK on your counter device.' },
                { value: 'bluetooth', label: 'Web Bluetooth (manual click)', desc: 'Click "Print" on each slip; the browser pairs with your BT thermal printer.' },
                { value: 'browser_print', label: 'Browser print (system dialog)', desc: 'Opens your system print dialog. Works with any printer your device knows.' },
                { value: 'none', label: 'Skip for now', desc: 'No printing — you can set this up later from Settings.' },
              ].map((opt) => (
                <label key={opt.value} className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="printerType"
                    value={opt.value}
                    checked={printer.printerType === opt.value}
                    onChange={() => setPrinter((p) => ({ ...p, printerType: opt.value }))}
                    className="mt-1"
                  />
                  <span>
                    <span className="font-medium">{opt.label}</span>
                    <span className="block text-xs text-gray-600">{opt.desc}</span>
                  </span>
                </label>
              ))}
            </div>

            {printer.printerType === 'agent' && (
              <div className="border rounded p-3 bg-gray-50">
                <p className="text-sm text-gray-700 mb-2">Pair your first printer device:</p>
                <Button type="button" variant="primary" onClick={() => setPairOpen(true)}>
                  + Pair a printer device
                </Button>
                <p className="text-xs text-gray-500 mt-2">
                  You can pair multiple devices later (counter PC, backup tablet) from Settings → Printer & Agent.
                </p>
              </div>
            )}

            <div className="flex flex-wrap gap-3">
              <Button type="submit" disabled={saving} loading={saving}>
                Save and continue
              </Button>
              {printer.printerType !== 'none' && printer.printerType !== 'agent' && (
                <Button type="button" variant="secondary" onClick={handleTestPrint}>
                  Test print
                </Button>
              )}
            </div>
            {testPrintMessage && (
              <p className="text-sm text-green-600">{testPrintMessage}</p>
            )}
          </form>
          <PairNewDeviceModal
            open={pairOpen}
            onClose={() => setPairOpen(false)}
            onPaired={() => {
              setPairOpen(false);
              setTestPrintMessage('Device paired! Click Save and continue.');
            }}
          />
          <Button
            type="button"
            variant="secondary"
            className="mt-4"
            onClick={() => setStep(3)}
          >
            Next: {isCloudKitchen ? 'Your ordering link' : 'Download QR PDF'}
          </Button>
        </Card>
      )}

      {step === 3 && isCloudKitchen && (
        <Card>
          <p className="mb-4 text-sm text-gray-600">Share this link so customers can order directly from your kitchen. Add it to your website, social media, or delivery platforms.</p>
          {!(restaurant?.slug ?? form?.slug ?? '').trim() && (
            <Alert variant="warning" className="mb-4">
              Please go back to &quot;Your kitchen&quot; and set your ordering link slug (e.g. my-kitchen) before continuing.
            </Alert>
          )}
          <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 font-mono text-sm break-all">
            {(import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '')}/order/{restaurant?.slug || form?.slug || 'your-slug'}
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                const url = (import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '') + '/order/' + (restaurant?.slug || form?.slug || '');
                navigator.clipboard?.writeText(url).then(() => setTestPrintMessage('Link copied!')).catch(() => {});
                setTimeout(() => setTestPrintMessage(''), 2000);
              }}
              disabled={!(restaurant?.slug ?? form?.slug ?? '').trim()}
            >
              Copy link
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setStep(4)}
              disabled={!(restaurant?.slug ?? form?.slug ?? '').trim()}
            >
              Next: Try it yourself
            </Button>
          </div>
        </Card>
      )}

      {step === 3 && !isCloudKitchen && (
        <Card>
          <p className="mb-4 text-gray-600">
            Download a PDF with QR codes for all your {isCafe || isQsr ? 'spots' : 'tables'}. Print and place one per{' '}
            {isCafe || isQsr ? 'spot' : 'table'}.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button type="button" onClick={handleDownloadPdf}>
              Download QR PDF
            </Button>
            {isCafe || isQsr ? (
              <Button type="button" variant="secondary" onClick={() => setStep(4)}>
                Next: Try it yourself
              </Button>
            ) : (
              <Button type="button" variant="secondary" onClick={handleFinish}>
                Finish and go to Dashboard
              </Button>
            )}
          </div>
        </Card>
      )}

      {step === 4 && (isCafe || isCloudKitchen || isQsr) && (
        <Card>
          <div className="space-y-5 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary-100">
              <span className="text-3xl">📱</span>
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">See what your customers see</h2>
              <p className="mt-1 text-sm text-gray-600">
                {isCloudKitchen
                  ? "Open your ordering link on your phone and place a test delivery order. You'll see the full flow exactly as your customers will."
                  : isQsr
                    ? "Scan a counter or table QR with your phone. You'll get the fast ordering flow your QSR customers use — tokens, pickup, and KDS."
                    : "Open your phone camera and scan one of the QR codes you just downloaded. You'll see your cafe menu exactly as a walk-in customer would."}
              </p>
            </div>
            <div className="rounded-lg border border-primary-200 bg-primary-50 px-4 py-3 text-left">
              <p className="text-sm font-medium text-primary-800">Quick checklist:</p>
              <ul className="mt-2 space-y-1.5 text-sm text-primary-700">
                {isCloudKitchen ? (
                  <>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">1.</span>
                      Open your ordering link on your phone
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">2.</span>
                      Add items and enter delivery address
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">3.</span>
                      Place a test order — watch it appear on KDS
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">4.</span>
                      Mark it "Ready" from KDS — customer sees live status
                    </li>
                  </>
                ) : isQsr ? (
                  <>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">1.</span>
                      Print or show a counter QR on a tablet or stand
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">2.</span>
                      Scan with another phone — order and get a token number
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">3.</span>
                      Watch the order on KDS / pickup board
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">4.</span>
                      Mark ready — customer sees live status
                    </li>
                  </>
                ) : (
                  <>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">1.</span>
                      Print or display a QR on your phone screen
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">2.</span>
                      Scan it with another phone — you'll see the ordering menu
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">3.</span>
                      Place a test order — watch it appear on your Pickup Board
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-primary-500">4.</span>
                      Mark it "Done" from the board — the customer sees "Ready for pickup"
                    </li>
                  </>
                )}
              </ul>
            </div>
            <div className="flex flex-wrap justify-center gap-3">
              {!isCloudKitchen && (isCafe || isQsr) && (
                <Button type="button" onClick={handleDownloadPdf}>
                  Download QR again
                </Button>
              )}
              {isCloudKitchen && !(restaurant?.slug ?? form?.slug ?? '').trim() && (
                <Alert variant="warning" className="w-full">
                  Please go back to &quot;Your kitchen&quot; and set your ordering link slug before finishing.
                </Alert>
              )}
              <Button
                type="button"
                variant="secondary"
                onClick={handleFinish}
                disabled={isCloudKitchen && !(restaurant?.slug ?? form?.slug ?? '').trim()}
              >
                Go to Dashboard
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
