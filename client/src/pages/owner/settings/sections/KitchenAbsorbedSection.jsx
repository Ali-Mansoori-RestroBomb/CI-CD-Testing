/**
 * KitchenAbsorbedSection — extracted from KitchenSettings.jsx.
 *
 * Contains:
 *   - Enable takeaway toggle
 *   - Smart KOT Rail toggle + auto-fire delay + station builder
 *
 * SKIPPED: Business type card (already in GeneralSection via BusinessTypeSection).
 *
 * Props: { restaurant, refetch, notify }
 *   notify(type, msg) — 'success' | 'error'
 */
import { useState, useEffect, useMemo } from 'react';
import axios from '../../../../api/axiosInstance.js';
import { listStaff } from '../../../../api/staff.js';
import Card from '../../../../components/ui/Card.jsx';
import Button from '../../../../components/ui/Button.jsx';
import Input from '../../../../components/ui/Input.jsx';

const COURSE_OPTIONS = [
  { value: 1, label: 'Starters' },
  { value: 2, label: 'Main Course' },
  { value: 3, label: 'Rice/Bread/Dal' },
  { value: 4, label: 'Desserts' },
  { value: 5, label: 'Beverages' },
];

const PRESETS = [
  {
    id: 'cafe',
    label: 'Cafe (1 station)',
    stations: [{ name: 'All Rounder', courseOrders: [1, 2, 3, 4, 5], chefCount: 2 }],
  },
  {
    id: 'indian_fine_dining',
    label: 'Indian Fine Dining',
    stations: [
      { name: 'Tandoor', courseOrders: [1], chefCount: 2 },
      { name: 'Main Course', courseOrders: [2, 3], chefCount: 3 },
      { name: 'Desserts', courseOrders: [4], chefCount: 1 },
      { name: 'Beverages', courseOrders: [5], chefCount: 1 },
    ],
  },
  {
    id: 'two_station',
    label: '2-Station Kitchen',
    stations: [
      { name: 'Hot Kitchen', courseOrders: [1, 2, 3], chefCount: 3 },
      { name: 'Cold/Desserts', courseOrders: [4, 5], chefCount: 1 },
    ],
  },
];

export default function KitchenAbsorbedSection({ restaurant, refetch, notify }) {
  const [takeawayEnabled, setTakeawayEnabled] = useState(
    restaurant?.settings?.takeawayEnabled ?? false,
  );
  const [kitchenMode, setKitchenMode] = useState('kds');
  const [railEnabled, setRailEnabled] = useState(false);
  const boardV2 = restaurant?.flags?.kitchenBoardV2 === true;
  const [autoFireBuffer, setAutoFireBuffer] = useState(3);
  const [stations, setStations] = useState([]);
  const [kitchenStaff, setKitchenStaff] = useState([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editIdx, setEditIdx] = useState(null);
  const [editForm, setEditForm] = useState({
  name: '',
  courseOrders: [],
  categories: [],
  menuItemIds: [],
  chefCount: 2,
  staffIds: [],
});
  // The menu, so a station can claim categories and dishes by name rather than by
  // course number. Courses cannot tell a latte from a sandwich on a cafe menu —
  // nearly everything there is course 5.
  const [menuItems, setMenuItems] = useState([]);
  const [dishQuery, setDishQuery] = useState('');

  useEffect(() => {
    const id = restaurant?._id;
    if (!id) return;
    axios.get(`/restaurants/${id}/menu/items`)
      .then(({ data }) => setMenuItems(Array.isArray(data) ? data : []))
      .catch(() => setMenuItems([]));
  }, [restaurant?._id]);

useEffect(() => {
  const id = restaurant?._id;
  if (!id) return;

  let cancelled = false;
  setStaffLoading(true);

  listStaff(id)
    .then(({ data }) => {
      if (cancelled) return;

      const staff = Array.isArray(data) ? data : [];
      setKitchenStaff(
        staff.filter(
          (member) => member.role === 'kitchen' && member.isActive !== false,
        ),
      );
    })
    .catch(() => {
      if (!cancelled) setKitchenStaff([]);
    })
    .finally(() => {
      if (!cancelled) setStaffLoading(false);
    });

  return () => {
    cancelled = true;
  };
}, [restaurant?._id]);

  // First-seen order, which the endpoint already sorts by category.
  const categoryOptions = useMemo(
    () => [...new Set(menuItems.map((m) => m.category).filter(Boolean))],
    [menuItems],
  );
  const visibleDishes = useMemo(() => {
    const q = dishQuery.trim().toLowerCase();
    return q ? menuItems.filter((m) => String(m.name || '').toLowerCase().includes(q)) : menuItems;
  }, [menuItems, dishQuery]);

  useEffect(() => {
    if (!restaurant) return;
    setTakeawayEnabled(restaurant.settings?.takeawayEnabled ?? false);
    const k = restaurant.settings?.kitchen;
    if (k) {
      setKitchenMode(k.mode === 'kot_only' ? 'kot_only' : 'kds');
      setRailEnabled(k.railModeEnabled === true);
      setAutoFireBuffer(k.autoFireBufferMinutes ?? 3);
      setStations(k.stations || []);
    }
  }, [restaurant]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await axios.patch('/restaurants/me', {
        settings: {
  takeawayEnabled,
  kitchen: {
            mode: kitchenMode,
            railModeEnabled: railEnabled,
            autoFireBufferMinutes: Number(autoFireBuffer) || 3,
            stations: stations.length > 0 ? stations : undefined,
          },
        },
      });
      refetch();
      notify('success', 'Kitchen settings saved.');
    } catch (err) {
      notify('error', err.response?.data?.error || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const applyPreset = (preset) => {
    setStations(preset.stations.map((s) => ({ ...s })));
    setRailEnabled(true);
  };

  const addStation = () => {
    setEditIdx(-1);
    setDishQuery('');
    setEditForm({ name: '', courseOrders: [], categories: [], menuItemIds: [], staffIds: [], chefCount: 2 });
  };

  const startEditStation = (idx) => {
    const s = stations[idx];
    setEditIdx(idx);
    setDishQuery('');
    setEditForm({
      name: s.name,
      courseOrders: [...(s.courseOrders || [])],
      categories: [...(s.categories || [])],
      menuItemIds: (s.menuItemIds || []).map(String),
      staffIds: (s.staffIds || []).map(String),
      chefCount: s.chefCount,
    });
  };

  const saveStation = () => {
    if (!editForm.name.trim()) return;
    // Spread the station being edited. This form knows about five fields, but a
    // station also carries printerKey — set on the KOT routing screen, with no
    // other UI here to put it back — and rebuilding the entry from scratch
    // silently dropped it the moment anyone renamed a station.
    const entry = {
      ...(editIdx === -1 ? {} : stations[editIdx]),
      name: editForm.name.trim(),
      courseOrders: editForm.courseOrders,
      categories: editForm.categories,
      menuItemIds: editForm.menuItemIds,
      staffIds: editForm.staffIds,
      chefCount: Math.max(1, Number(editForm.chefCount) || 2),
    };
    if (editIdx === -1) {
      setStations((prev) => [...prev, entry]);
    } else {
      setStations((prev) => prev.map((s, i) => (i === editIdx ? entry : s)));
    }
    setEditIdx(null);
  };

  const removeStation = (idx) => {
    setStations((prev) => prev.filter((_, i) => i !== idx));
  };

  const toggleCourse = (val) => {
    setEditForm((prev) => ({
      ...prev,
      courseOrders: prev.courseOrders.includes(val)
        ? prev.courseOrders.filter((c) => c !== val)
        : [...prev.courseOrders, val].sort((a, b) => a - b),
    }));
  };

  /** Categories and dishes are plain membership — no ordering to preserve. */
  const toggleIn = (key, val) => {
    setEditForm((prev) => {
      const list = prev[key] || [];
      return { ...prev, [key]: list.includes(val) ? list.filter((v) => v !== val) : [...list, val] };
    });
  };

  const CHIP = 'rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';
  const chipClass = (on) => `${CHIP} ${on ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-300 bg-white text-gray-700'}`;

  return (
    <div className="space-y-4">
      {/* How the kitchen works — screen, or printed tickets only. Moved to the
          "Kitchen display" section's own on/off switch once flags.unifiedKds
          is on — that section is the one place every kitchen-screen behaviour
          lives now, and this radio wrote the same settings.kitchen.mode. */}
      {restaurant?.flags?.unifiedKds !== true && (
        <Card className="mb-0">
          <h3 className="text-base font-semibold text-gray-900">How the kitchen works</h3>
          <p className="mt-1 text-sm text-gray-500">
            Some kitchens work from a screen; others work from the printed ticket.
          </p>
          <div className="mt-3 space-y-2">
            <label className="flex items-start gap-3 text-sm text-gray-700">
              <input
                type="radio"
                name="kitchenMode"
                value="kds"
                checked={kitchenMode === 'kds'}
                onChange={() => setKitchenMode('kds')}
                aria-label="Kitchen display"
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">Kitchen display</span>
                <span className="block text-xs text-gray-500">The kitchen works from a screen.</span>
              </span>
            </label>
            <label className="flex items-start gap-3 text-sm text-gray-700">
              <input
                type="radio"
                name="kitchenMode"
                value="kot_only"
                checked={kitchenMode === 'kot_only'}
                onChange={() => setKitchenMode('kot_only')}
                aria-label="Printed tickets only"
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">Printed tickets only</span>
                <span className="block text-xs text-gray-500">
                  No kitchen screen anywhere in the app. Tickets print exactly as they do now.
                </span>
              </span>
            </label>
          </div>
        </Card>
      )}

      {/* Enable takeaway */}
      <Card className="mb-0">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-gray-900">Enable takeaway</h3>
            <p className="mt-1 text-sm text-gray-500">
              Let customers choose &quot;Take away&quot; at counter or &quot;Pack some items&quot; at
              checkout.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={takeawayEnabled}
            aria-label="Enable takeaway"
            onClick={() => setTakeawayEnabled((v) => !v)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 ${takeawayEnabled ? 'bg-primary-600' : 'bg-gray-200'}`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${takeawayEnabled ? 'translate-x-5' : 'translate-x-0'}`}
            />
          </button>
        </div>
      </Card>

      {/* Smart KOT Rail + auto-fire delay moved to the "Kitchen display" section
          (Course rail / Gap between courses) once flags.unifiedKds is on — that
          section is the one place every kitchen-screen behaviour lives now. */}
      {restaurant?.flags?.unifiedKds !== true && (
        <>
          <Card className="mb-0">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-gray-900">Smart KOT Rail</h3>
                <p className="mt-1 text-sm text-gray-500">
                  Orders auto-advance to preparing. Items grouped by course. Kitchen does one tap per
                  wave.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={railEnabled}
                aria-label="Smart KOT Rail"
                onClick={() => setRailEnabled((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 ${railEnabled ? 'bg-primary-600' : 'bg-gray-200'}`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${railEnabled ? 'translate-x-5' : 'translate-x-0'}`}
                />
              </button>
            </div>
          </Card>

          {/* Auto-fire delay is genuinely rail-only: it is the wait before firing the
              next WAVE, and waves exist only on the rail. Stations are NOT — they drive
              KOT printer routing and the station picker on every board — so the editor
              below sits outside this gate. It used to be inside, which meant an owner
              who had not turned the rail on could not define a station at all, with
              nothing on screen to say that the rail toggle was what was hiding it. */}
          {railEnabled && (
            <Card title="Auto-fire delay" className="mb-0">
              <p className="mb-3 text-sm text-gray-500">
                After kitchen taps &quot;Done&quot; on a wave, how many minutes to wait before firing
                the next course. This gives runners time to walk food to the table.
              </p>
              <div className="flex items-center gap-3">
                <Input
                  type="number"
                  min="1"
                  max="15"
                  value={autoFireBuffer}
                  onChange={(e) => setAutoFireBuffer(e.target.value)}
                  className="w-24"
                />
                <span className="text-sm text-gray-600">minutes</span>
              </div>
            </Card>
          )}
        </>
      )}

      {/* Outside the rail gate only where flags.kitchenBoardV2 is on. The editor
          being rail-only was a bug — stations drive printer routing and every
          board — but un-hiding it makes a card appear in every outlet's settings
          on deploy, which is a change nobody asked for. Rail stores keep seeing it
          exactly as before either way. A unified-KDS store edits its stations
          here too (spec 2026-10-07 — station tabs on the board come from them). */}
      {(railEnabled || boardV2 || restaurant?.flags?.unifiedKds === true) && (
      <Card title="Kitchen Stations" className="mb-0">
        <p className="mb-4 text-sm text-gray-500">
          Define your kitchen stations. Each station handles specific courses and has a set
          number of active slots (chefs). Stations decide which printer a dish&apos;s KOT
          goes to, and let a screen show one station&apos;s work — on any kitchen board,
          not just the rail.
        </p>

            <div className="mb-4 flex flex-wrap gap-2">
              <span className="self-center text-xs font-medium text-gray-500">Presets:</span>
              {PRESETS.map((p) => (
                <Button key={p.id} size="sm" variant="secondary" onClick={() => applyPreset(p)}>
                  {p.label}
                </Button>
              ))}
            </div>

            {stations.length > 0 && (
              <div className="mb-4 space-y-2">
                {stations.map((s, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-4 py-3"
                  >
                    <div>
                      <span className="font-medium text-gray-900">{s.name}</span>
                      <span className="ml-3 text-sm text-gray-500">
                        {s.courseOrders
                          .map((c) => COURSE_OPTIONS.find((o) => o.value === c)?.label || c)
                          .join(', ')}
                      </span>
                      {(s.categories || []).length > 0 && (
                        <span className="ml-3 text-sm text-gray-500">
                          {s.categories.join(', ')}
                        </span>
                      )}
                      {(s.menuItemIds || []).length > 0 && (
                        <span className="ml-3 text-sm text-gray-500">
                          {s.menuItemIds.length} dish{s.menuItemIds.length !== 1 ? 'es' : ''}
                        </span>
                      )}
                      <span className="ml-3 text-sm text-gray-500">
                        {s.chefCount} chef{s.chefCount !== 1 ? 's' : ''}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => startEditStation(idx)}
                        className="text-sm font-medium text-primary-600 hover:underline focus:outline-none focus-visible:underline"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => removeStation(idx)}
                        className="text-sm font-medium text-red-600 hover:underline focus:outline-none focus-visible:underline"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {editIdx != null ? (
              <div className="rounded-lg border border-primary-200 bg-primary-50/30 p-4">
                <div className="mb-3">
                  <Input
                    label="Station name"
                    placeholder="e.g. Tandoor, Main Kitchen"
                    value={editForm.name}
                    onChange={(e) => setEditForm((p) => ({ ...p, name: e.target.value }))}
                  />
                </div>
                <div className="mb-3">
                  <label className="mb-1 block text-sm font-medium text-gray-700">
                    Courses handled
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {COURSE_OPTIONS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => toggleCourse(c.value)}
                        className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                          editForm.courseOrders.includes(c.value)
                            ? 'border-primary-600 bg-primary-50 text-primary-700'
                            : 'border-gray-300 bg-white text-gray-700'
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
                {categoryOptions.length > 0 && (
                  <div className="mb-3">
                    <label className="mb-1 block text-sm font-medium text-gray-700">
                      Categories handled
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {categoryOptions.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => toggleIn('categories', c)}
                          className={chipClass(editForm.categories.includes(c))}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {menuItems.length > 0 && (
                  <div className="mb-3">
                    <label className="mb-1 block text-sm font-medium text-gray-700">
                      Individual dishes
                    </label>
                    <input
                      type="text"
                      placeholder="Search dishes"
                      value={dishQuery}
                      onChange={(e) => setDishQuery(e.target.value)}
                      className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none"
                    />
                    <div className="mt-2 flex max-h-48 flex-wrap gap-2 overflow-y-auto">
                      {visibleDishes.map((m) => (
                        <button
                          key={m._id}
                          type="button"
                          onClick={() => toggleIn('menuItemIds', String(m._id))}
                          className={chipClass(editForm.menuItemIds.includes(String(m._id)))}
                        >
                          {m.name}
                        </button>
                      ))}
                      {visibleDishes.length === 0 && (
                        <p className="text-sm text-gray-500">No dish matches that.</p>
                      )}
                    </div>
                  </div>
                )}
                <div className="mb-3">
                  <Input
                    type="number"
                    label="Chef count (active slots)"
                    min="1"
                    max="20"
                    value={editForm.chefCount}
                    onChange={(e) => {
  const count = Math.max(1, Number(e.target.value) || 1);
  setEditForm((prev) => ({
    ...prev,
    chefCount: e.target.value,
    staffIds: prev.staffIds.slice(0, count),
  }));
}}/></div>
<div className="mb-4">
  <label className="mb-2 block text-sm font-medium text-gray-700">
    Assign chefs to this station
  </label>

  <p className="mb-2 text-xs text-gray-500">
    Select up to {Math.max(1, Number(editForm.chefCount) || 2)} active kitchen staff members.
  </p>

  {staffLoading ? (
    <p className="text-sm text-gray-500">Loading kitchen staff...</p>
  ) : kitchenStaff.length === 0 ? (
    <p className="text-sm text-amber-700">
      No active kitchen staff found. Add kitchen staff from Team Settings first.
    </p>
  ) : (
    <div className="space-y-2">
      {kitchenStaff.map((member) => {
        const staffId = String(member._id);
        const selected = editForm.staffIds.includes(staffId);
        const limitReached =
          !selected &&
          editForm.staffIds.length >= Math.max(1, Number(editForm.chefCount) || 2);

        return (
          <label
            key={staffId}
            className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white p-2 text-sm"
          >
            <input
              type="checkbox"
              checked={selected}
              disabled={limitReached}
              onChange={() => {
                setEditForm((prev) => ({
                  ...prev,
                  staffIds: selected
                    ? prev.staffIds.filter((id) => id !== staffId)
                    : [...prev.staffIds, staffId],
                }));
              }}
            />
            <span className="font-medium text-gray-800">
              {member.name || member.fullName || member.email || 'Unnamed chef'}
            </span>
          </label>
        );
      })}
    </div>
  )}
</div>

                <div className="flex gap-2">
                  <Button size="sm" onClick={saveStation}>
                    {editIdx === -1 ? 'Add' : 'Save'}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setEditIdx(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
        ) : (
          <Button size="sm" variant="secondary" onClick={addStation}>
            + Add Station
          </Button>
        )}
      </Card>
      )}

      <div className="flex justify-end pt-2">
        <Button onClick={handleSave} disabled={saving}>
          {saving ? 'Saving...' : 'Save kitchen settings'}
        </Button>
      </div>
    </div>
  );
}
