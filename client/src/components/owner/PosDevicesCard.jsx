import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../ui/Card.jsx';

/**
 * Which counter each till stands on.
 *
 * Counter orders all share one table, so the till that rang a sale is the only
 * thing that can tell the Main counter from the Toy shop — and that decides where
 * the bill prints. Set here rather than on the device itself: an owner wiring up
 * printers should not have to walk to every till.
 */
export default function PosDevicesCard({ restaurant, onSaved }) {
  const [devices, setDevices] = useState([]);
  const [savingId, setSavingId] = useState(null);
  const areas = restaurant?.settings?.serviceAreas || [];

  useEffect(() => {
    axios.get('/restaurants/me/pos-devices')
      .then(({ data }) => setDevices(data?.devices || []))
      .catch(() => setDevices([]));
  }, []);

  const assign = async (deviceId, areaName) => {
    setSavingId(deviceId);
    setDevices((prev) => prev.map((d) => (d.deviceId === deviceId ? { ...d, areaName } : d)));
    try {
      await axios.patch(`/restaurants/me/pos-devices/${deviceId}`, { areaName });
      onSaved?.();
    } finally {
      setSavingId(null);
    }
  };

  return (
    <Card>
      <h3 className="text-base font-semibold text-gray-900">Tills</h3>
      <p className="mt-1 mb-4 text-sm text-gray-600">
        Which counter each till stands on. This is what decides where a walk-in
        sale&apos;s bill prints.
      </p>

      {devices.length === 0 ? (
        <p className="text-sm text-gray-500">
          No till has connected yet. Open the POS on each machine once and it will
          appear here.
        </p>
      ) : (
        <ul className="space-y-3">
          {devices.map((d) => (
            <li key={d.deviceId} className="flex flex-wrap items-center justify-between gap-3">
              <label
                htmlFor={`area-${d.deviceId}`}
                className="text-sm font-medium text-gray-900"
              >
                Service area for Till {d.label}
              </label>
              <select
                id={`area-${d.deviceId}`}
                className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                value={d.areaName || ''}
                disabled={savingId === d.deviceId}
                onChange={(e) => assign(d.deviceId, e.target.value)}
              >
                <option value="">Not assigned</option>
                {areas.map((a) => (
                  <option key={a.name} value={a.name}>{a.name}</option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
