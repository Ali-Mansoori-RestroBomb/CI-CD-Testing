import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

/**
 * KotSettings — Kitchen Order Ticket toggles.
 *
 * Props:
 *   restaurant      — the full restaurant object (reads settings.kot)
 *   onSettingsSaved — called (with no args) after any successful save
 */
export default function KotSettings({ restaurant, onSettingsSaved }) {
  const kot = restaurant?.settings?.kot ?? {};

  const [kotEnabled, setKotEnabled] = useState(kot.enabled !== false);
  const [printForTakeaway, setPrintForTakeaway] = useState(kot.printForTakeaway ?? true);
  // Whether an order the customer placed in the app also prints a bill. Not part
  // of settings.kot — it governs the BILL — but it belongs beside the KOT
  // toggles, because "what comes out of the printer" is one question to an owner.
  const [skipAppBill, setSkipAppBill] = useState(
    restaurant?.settings?.billPrint?.skipForAppOrders === true,
  );
  const [saving, setSaving] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function saveAppBill(next) {
    setSaving(true);
    setError('');
    try {
      await axios.patch('/restaurants/me', { settings: { billPrint: { skipForAppOrders: next } } });
      setSuccess('App order setting saved');
      onSettingsSaved?.();
      setTimeout(() => setSuccess(''), 2000);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save app order setting');
    } finally {
      setSaving(false);
    }
  }

  function handleSkipAppBillChange(e) {
    const next = e.target.checked;
    setSkipAppBill(next);
    saveAppBill(next);
  }

  async function save(next) {
    setSaving(true);
    setError('');
    try {
      await axios.patch('/restaurants/me', { settings: { kot: next } });
      setSuccess('KOT setting saved');
      onSettingsSaved?.();
      setTimeout(() => setSuccess(''), 2000);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save KOT setting');
    } finally {
      setSaving(false);
    }
  }

  function handleEnabledChange(e) {
    const next = e.target.checked;
    setKotEnabled(next);
    save({ enabled: next, printForTakeaway });
  }

  function handlePrintForTakeawayChange(e) {
    const next = e.target.checked;
    setPrintForTakeaway(next);
    save({ enabled: kotEnabled, printForTakeaway: next });
  }

  async function testPrint() {
    setTestBusy(true);
    setError('');
    try {
      const res = await axios.post('/restaurants/me/settings/test-print?type=kot');
      setSuccess(res.data?.message || 'Test KOT sent');
      setTimeout(() => setSuccess(''), 2500);
    } catch (err) {
      setError(err.response?.data?.error || 'Test print failed');
    } finally {
      setTestBusy(false);
    }
  }

  return (
    <div>
      <h4 className="font-semibold text-gray-900">Kitchen Order Tickets (KOT)</h4>
      <p className="text-sm text-gray-600">
        Print a kitchen-formatted slip alongside the bill on every order.
      </p>

      {/* KOT enabled toggle */}
      <div className="mt-3 flex items-center justify-between">
        <label
          htmlFor="kot-enabled"
          className="text-sm text-gray-700 select-none cursor-pointer"
        >
          Enable Kitchen Order Tickets
        </label>
        <label className="relative inline-flex cursor-pointer items-center">
          <input
            id="kot-enabled"
            type="checkbox"
            className="sr-only peer"
            aria-label="Enable Kitchen Order Tickets"
            checked={kotEnabled}
            disabled={saving}
            onChange={handleEnabledChange}
          />
          <div className="w-11 h-6 bg-gray-200 peer-checked:bg-orange-500 rounded-full peer peer-checked:after:translate-x-full after:absolute after:left-[2px] after:top-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all" />
        </label>
      </div>

      {/* Print for takeaway/counter toggle */}
      <div className="mt-3 flex items-center justify-between">
        <label
          htmlFor="kot-print-takeaway"
          className="text-sm text-gray-700 select-none cursor-pointer"
        >
          Print KOT for takeaway/counter
        </label>
        <label className="relative inline-flex cursor-pointer items-center">
          <input
            id="kot-print-takeaway"
            type="checkbox"
            className="sr-only peer"
            aria-label="Print KOT for takeaway/counter"
            checked={printForTakeaway}
            disabled={saving}
            onChange={handlePrintForTakeawayChange}
          />
          <div className="w-11 h-6 bg-gray-200 peer-checked:bg-orange-500 rounded-full peer peer-checked:after:translate-x-full after:absolute after:left-[2px] after:top-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all" />
        </label>
      </div>
      <p className="text-xs text-gray-500 mt-1">
        When unchecked, takeaway and counter orders skip the KOT. Dine-in KOT is unaffected.
      </p>

      {/* Bill for app orders */}
      <div className="mt-4 border-t border-gray-100 pt-3 flex items-center justify-between">
        <label
          htmlFor="skip-app-bill"
          className="text-sm text-gray-700 select-none cursor-pointer"
        >
          Skip the bill for app orders
        </label>
        <label className="relative inline-flex cursor-pointer items-center">
          <input
            id="skip-app-bill"
            type="checkbox"
            className="sr-only peer"
            aria-label="Skip the bill for app orders"
            checked={skipAppBill}
            disabled={saving}
            onChange={handleSkipAppBillChange}
          />
          <div className="w-11 h-6 bg-gray-200 peer-checked:bg-orange-500 rounded-full peer peer-checked:after:translate-x-full after:absolute after:left-[2px] after:top-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all" />
        </label>
      </div>
      <p className="text-xs text-gray-500 mt-1">
        When on, an order placed by a customer in the app prints only its kitchen
        ticket. The customer already has the bill on their phone. Kiosk orders and
        anything your staff punch still print a bill as usual.
      </p>

      {/* Test print button */}
      <button
        type="button"
        onClick={testPrint}
        disabled={testBusy}
        className="mt-3 px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 disabled:opacity-50 rounded border border-gray-300"
      >
        {testBusy ? 'Sending...' : 'Test print KOT'}
      </button>

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      {success && <p className="mt-2 text-sm text-green-600">{success}</p>}
    </div>
  );
}
