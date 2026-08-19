import { useState, useEffect, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import { printerRoles } from '../../utils/printerKeys.js';

/**
 * Which printer each hall or counter uses for its bills, and for the kitchen lines
 * no station claimed.
 *
 * Area names are NEVER typed here. They must match `Table.floorOrWing` exactly or
 * they route nothing, so the list is derived from the tables themselves. An area
 * still named in settings but no longer on any table is merged in, so deleting a
 * table cannot silently strand its configuration.
 */
export default function ServiceAreasCard({ restaurant, onSaved }) {
  const [tables, setTables] = useState([]);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);

  const stations = restaurant?.settings?.kitchen?.stations || [];
  const roles = useMemo(() => printerRoles(stations), [stations]);

  useEffect(() => {
    const rid = restaurant?._id;
    if (!rid) return;
    axios.get(`/restaurants/${rid}/orders/tables-with-status`)
      .then(({ data }) => setTables(Array.isArray(data) ? data : (data?.tables || [])))
      .catch(() => setTables([]));
  }, [restaurant?._id]);

  useEffect(() => {
    const saved = restaurant?.settings?.serviceAreas || [];
    setDraft(Object.fromEntries(saved.map((a) => [a.name, {
      billPrinterKey: a.billPrinterKey || '',
      kotFallbackKey: a.kotFallbackKey || '',
    }])));
  }, [restaurant]);

  const areaNames = useMemo(() => {
    const fromTables = tables.map((t) => t.floorOrWing).filter(Boolean);
    const fromSettings = (restaurant?.settings?.serviceAreas || []).map((a) => a.name);
    return [...new Set([...fromTables, ...fromSettings])];
  }, [tables, restaurant]);

  const setKey = (area, field, value) => {
    setDraft((prev) => ({ ...prev, [area]: { ...(prev[area] || {}), [field]: value } }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const serviceAreas = areaNames.map((name) => {
        const row = draft[name] || {};
        const out = { name };
        if (row.billPrinterKey) out.billPrinterKey = row.billPrinterKey;
        if (row.kotFallbackKey) out.kotFallbackKey = row.kotFallbackKey;
        return out;
      });
      await axios.patch('/restaurants/me', { settings: { serviceAreas } });
      onSaved?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <h3 className="text-base font-semibold text-gray-900">Service areas</h3>
      <p className="mt-1 mb-4 text-sm text-gray-600">
        Bills print at the area the order came from. Kitchen lines no station claimed
        print there too.
      </p>

      {areaNames.length === 0 ? (
        <p className="text-sm text-gray-500">
          Set a floor or wing on your tables to define service areas.
        </p>
      ) : (
        <>
          <div className="space-y-4">
            {areaNames.map((name) => (
              <div key={name} className="rounded-lg border border-gray-200 p-3">
                <p className="mb-2 font-medium text-gray-900">{name}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {[
                    { field: 'billPrinterKey', label: `Bill printer for ${name}` },
                    { field: 'kotFallbackKey', label: `KOT printer for ${name}` },
                  ].map(({ field, label }) => (
                    <div key={field}>
                      <label
                        htmlFor={`${field}-${name}`}
                        className="mb-1 block text-sm font-medium text-gray-700"
                      >
                        {label}
                      </label>
                      <select
                        id={`${field}-${name}`}
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                        value={draft[name]?.[field] || ''}
                        onChange={(e) => setKey(name, field, e.target.value)}
                      >
                        <option value="">Use the default</option>
                        {roles.map((r) => (
                          <option key={r.key} value={r.key}>{r.label}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex justify-end">
            <Button onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : 'Save service areas'}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
