import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import LaunchpadStep from '../../components/owner/LaunchpadStep.jsx';
import PairNewDeviceModal from '../../components/owner/PairNewDeviceModal.jsx';

const SEGMENT_LABELS = {
  cafe: 'Cafe',
  qsr: 'QSR',
  cloud_kitchen: 'Cloud Kitchen',
  restro: 'Restaurant',
  restro_hotel: 'Hotel Restaurant',
  bar_restro: 'Bar & Restaurant',
  bar_restro_hotel: 'Bar & Hotel',
  other: 'Other',
};

export default function Launchpad() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [restaurant, setRestaurant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tableCount, setTableCount] = useState(5);
  const [tableAc, setTableAc] = useState(false);
  const [tableCreating, setTableCreating] = useState(false);
  const [printerType, setPrinterType] = useState('none');
  const [pairOpen, setPairOpen] = useState(false);
  const [printerSaving, setPrinterSaving] = useState(false);
  const [addressForm, setAddressForm] = useState({ city: '', address: '', gstin: '', email: '' });
  const [addressSaving, setAddressSaving] = useState(false);
  const [goingLive, setGoingLive] = useState(false);

  const fetchRestaurant = useCallback(async () => {
    try {
      const { data } = await axios.get('/restaurants/me');
      setRestaurant(data);
      setPrinterType(data.settings?.printerType || 'none');
      setAddressForm({
        city: data.city || '',
        address: data.address || '',
        gstin: data.gstin || '',
        email: data.owner?.email?.includes('@placeholder') ? '' : data.owner?.email || '',
      });
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRestaurant();
  }, [fetchRestaurant]);

  const steps = restaurant?.onboarding?.completedSteps || [];
  const isComplete = (step) => steps.includes(step);

  const markStep = async (step) => {
    try {
      await axios.patch('/restaurants/me/onboarding', { completedStep: step });
      setRestaurant((prev) => ({
        ...prev,
        onboarding: {
          ...prev.onboarding,
          completedSteps: [...(prev.onboarding?.completedSteps || []), step],
        },
      }));
    } catch {
      // continue
    }
  };

  const handleCreateTables = async () => {
    setTableCreating(true);
    try {
      await axios.post(`/restaurants/${restaurantId}/tables/bulk`, {
        count: tableCount,
        isAc: tableAc,
        capacity: 4,
      });
      await markStep('tables');
      fetchRestaurant();
    } catch {
      // handle
    } finally {
      setTableCreating(false);
    }
  };

  const handleSavePrinter = async () => {
    setPrinterSaving(true);
    try {
      await axios.patch('/restaurants/me', { settings: { printerType } });
      await markStep('printer');
      fetchRestaurant();
    } catch {
      // handle
    } finally {
      setPrinterSaving(false);
    }
  };

  const handleSaveAddress = async () => {
    setAddressSaving(true);
    try {
      const patch = {
        city: addressForm.city,
        address: addressForm.address,
      };
      if (addressForm.gstin) patch.gstin = addressForm.gstin;
      if (addressForm.email && !addressForm.email.toLowerCase().includes('@placeholder.restrobomb.com')) {
        patch.owner = { email: addressForm.email };
      }
      await axios.patch('/restaurants/me', patch);
      await markStep('address');
      fetchRestaurant();
    } catch {
      // handle
    } finally {
      setAddressSaving(false);
    }
  };

  const handleGoLive = async () => {
    setGoingLive(true);
    try {
      await axios.patch('/restaurants/me/onboarding', { phase: 'live' });
      navigate('/dashboard', { replace: true });
    } catch {
      // handle
    } finally {
      setGoingLive(false);
    }
  };

  const essentialsDone = isComplete('restaurant') && isComplete('menu') && isComplete('tables');

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-600 border-t-transparent" />
      </div>
    );
  }

  const completedCount = steps.length;
  const totalSteps = 7;
  const segmentLabel = SEGMENT_LABELS[restaurant?.segment] || restaurant?.segment || 'Restaurant';

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-lg">
        <h1 className="text-2xl font-bold text-gray-900">{restaurant?.name}</h1>
        <div className="mt-3 flex items-center gap-3">
          <div className="h-2 flex-1 rounded-full bg-gray-200">
            <div
              className="h-2 rounded-full bg-primary-600 transition-all"
              style={{ width: `${(completedCount / totalSteps) * 100}%` }}
            />
          </div>
          <span className="text-sm font-medium text-gray-500">
            {completedCount}/{totalSteps}
          </span>
        </div>

        <h2 className="mb-4 mt-8 text-sm font-semibold uppercase tracking-wide text-gray-500">Get ready to launch</h2>

        <div className="space-y-3">
          <LaunchpadStep
            label="Create your restaurant"
            completed={isComplete('restaurant')}
            completedSummary={`${restaurant?.name} · ${segmentLabel}`}
          />

          <LaunchpadStep
            label="Add your menu"
            completed={isComplete('menu')}
            completedSummary="Menu added"
            actionLabel="Edit menu →"
            onAction={() => navigate('/menu')}
            description="Add items, prices, and categories"
          >
            <button
              type="button"
              onClick={() => navigate('/onboarding/menu')}
              className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white"
            >
              Add menu now
            </button>
          </LaunchpadStep>

          <LaunchpadStep
            label="Set up tables / counter"
            completed={isComplete('tables')}
            description="How many tables or ordering spots?"
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-sm text-gray-700">Tables:</label>
                <input
                  type="number"
                  value={tableCount}
                  onChange={(e) => setTableCount(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-20 rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  min="1"
                  max="100"
                />
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={tableAc} onChange={(e) => setTableAc(e.target.checked)} />
                  AC section
                </label>
              </div>
              <button
                type="button"
                onClick={handleCreateTables}
                disabled={tableCreating}
                className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {tableCreating ? 'Creating...' : `Create ${tableCount} tables`}
              </button>
            </div>
          </LaunchpadStep>

          <LaunchpadStep
            label="Download QR codes"
            completed={isComplete('qr')}
            description="Print and place on tables"
          >
            <button
              type="button"
              onClick={async () => {
                navigate('/tables');
                await markStep('qr');
              }}
              className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white"
            >
              Go to tables — download QR PDF
            </button>
          </LaunchpadStep>

          <LaunchpadStep
            label="Add your address & details"
            completed={isComplete('address')}
            description="City, address, GSTIN, email"
          >
            <div className="space-y-3">
              <input
                placeholder="City"
                value={addressForm.city}
                onChange={(e) => setAddressForm((p) => ({ ...p, city: e.target.value }))}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <input
                placeholder="Address"
                value={addressForm.address}
                onChange={(e) => setAddressForm((p) => ({ ...p, address: e.target.value }))}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <input
                placeholder="GSTIN (optional)"
                value={addressForm.gstin}
                onChange={(e) => setAddressForm((p) => ({ ...p, gstin: e.target.value }))}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <input
                placeholder="Email"
                type="email"
                value={addressForm.email}
                onChange={(e) => setAddressForm((p) => ({ ...p, email: e.target.value }))}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={handleSaveAddress}
                disabled={addressSaving}
                className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {addressSaving ? 'Saving...' : 'Save details'}
              </button>
            </div>
          </LaunchpadStep>

          <LaunchpadStep
            label="Configure printer"
            completed={isComplete('printer')}
            description="Thermal receipt printer"
          >
            <div className="space-y-3">
              <div className="space-y-2">
                {[
                  { value: 'agent', label: 'Agent (recommended)', desc: 'Silent prints via the EXE / APK on your counter device.' },
                  { value: 'bluetooth', label: 'Web Bluetooth', desc: 'Click "Print" to pair your BT thermal printer in the browser.' },
                  { value: 'browser_print', label: 'Browser print', desc: 'Opens the system print dialog. Any printer your device knows.' },
                  { value: 'none', label: 'Skip for now', desc: 'No printing — set up later in Settings → Printer & Agent.' },
                ].map((opt) => (
                  <label key={opt.value} className="flex items-start gap-2 cursor-pointer text-sm">
                    <input
                      type="radio"
                      name="launchpadPrinterType"
                      value={opt.value}
                      checked={printerType === opt.value}
                      onChange={() => setPrinterType(opt.value)}
                      className="mt-1"
                    />
                    <span>
                      <span className="font-medium">{opt.label}</span>
                      <span className="block text-xs text-gray-600">{opt.desc}</span>
                    </span>
                  </label>
                ))}
              </div>
              <button
                type="button"
                onClick={handleSavePrinter}
                disabled={printerSaving}
                className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {printerSaving ? 'Saving...' : 'Save printer config'}
              </button>
              {printerType === 'agent' && (
                <button
                  type="button"
                  onClick={() => setPairOpen(true)}
                  className="w-full rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white"
                >
                  + Pair a printer device
                </button>
              )}
            </div>
            <PairNewDeviceModal
              open={pairOpen}
              onClose={() => setPairOpen(false)}
              onPaired={() => {
                setPairOpen(false);
                markStep('printer');
                fetchRestaurant();
              }}
            />
          </LaunchpadStep>

          <LaunchpadStep
            label="Place a test order"
            completed={isComplete('testOrder')}
            description="Scan your own QR, place an order, see it on screen"
          >
            <p className="mb-3 text-sm text-gray-600">
              Download your QR codes, scan one with your phone, and place a test order to see the full customer
              experience.
            </p>
            <button
              type="button"
              onClick={async () => {
                await markStep('testOrder');
                fetchRestaurant();
              }}
              className="w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-700"
            >
              I&apos;ve tested it ✓
            </button>
          </LaunchpadStep>
        </div>

        <div className="mt-8">
          <button
            type="button"
            onClick={handleGoLive}
            disabled={!essentialsDone || goingLive}
            className="w-full rounded-xl bg-primary-600 px-4 py-4 text-base font-bold text-white transition hover:bg-primary-700 disabled:opacity-40"
          >
            {goingLive ? 'Going live...' : 'Go Live'}
          </button>
          {!essentialsDone && (
            <p className="mt-2 text-center text-xs text-gray-400">Complete restaurant, menu, and tables to go live</p>
          )}
        </div>
      </div>
    </div>
  );
}
