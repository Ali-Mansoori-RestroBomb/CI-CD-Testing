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

  const [added, setAdded] = useState([]);
  const [newArea, setNewArea] = useState('');

  const stations = restaurant?.settings?.kitchen?.stations || [];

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

  // Tables supply the halls. Counters cannot come from a table at all — every
  // counter order is assigned the outlet's single counter-type table — so those
  // are named by hand. Saved settings are unioned in so an area whose tables were
  // deleted keeps its configuration instead of vanishing on the next save.
  const areaNames = useMemo(() => {
    const fromTables = tables.map((t) => t.floorOrWing).filter(Boolean);
    const fromSettings = (restaurant?.settings?.serviceAreas || []).map((a) => a.name);
    return [...new Set([...fromTables, ...fromSettings, ...added])];
  }, [tables, restaurant, added]);

  // Areas are offered as printer targets too: a hall needs a printer of its own,
  // and it cannot borrow a station's key because it cooks nothing.
  const roles = useMemo(
    () => printerRoles(stations, areaNames.map((name) => ({ name }))),
    [stations, areaNames],
  );

  const addArea = () => {
    const name = newArea.trim();
    if (!name || areaNames.includes(name)) return;
    setAdded((prev) => [...prev, name]);
    setNewArea('');
  };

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

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <div className="grow">
          <label htmlFor="new-service-area" className="mb-1 block text-sm font-medium text-gray-700">
            Add a service area
          </label>
          <input
            id="new-service-area"
            type="text"
            placeholder="e.g. Main counter"
            value={newArea}
            onChange={(e) => setNewArea(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addArea(); } }}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </div>
        <Button variant="secondary" onClick={addArea}>Add area</Button>
      </div>

      {areaNames.length === 0 ? (
        <p className="text-sm text-gray-500">
          Set a floor or wing on your tables, or add a counter above, to define service areas.
        </p>
      ) : (
        <>
          <div className="space-y-4">
            {areaNames.map((name) => (
              <div key={name} className="rounded-lg border border-gray-200 p-3">
                <h4 className="mb-2 font-medium text-gray-900">{name}</h4>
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
                        {[
                          { hint: 'Kitchen station', group: 'Stations' },
                          { hint: 'Service area', group: 'Service areas' },
                          { hint: null, group: 'Counter' },
                        ].map(({ hint, group }) => {
                          const inGroup = roles.filter((r) => (hint ? r.hint === hint : r.hint !== 'Kitchen station' && r.hint !== 'Service area'));
                          if (!inGroup.length) return null;
                          return (
                            <optgroup key={group} label={group}>
                              {inGroup.map((r) => (
                                <option key={r.key} value={r.key}>{r.label}</option>
                              ))}
                            </optgroup>
                          );
                        })}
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
